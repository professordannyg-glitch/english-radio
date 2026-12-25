// Saves the prepared scripts of data/transcripts into lesson_transcripts (CLAUDE.md §18.11, §19). Used by the deploy
// (scripts/import-transcripts.ts, plain Node: relative .ts imports only) and by the Studio (after an upload, and the
// "Import transcripts" button). Rules: ambiguous and unmatched titles are only reported; an existing transcript is
// never overwritten, except an untouched earlier import that now has measured times and lines with broken letters; audio is never touched.
import { and, eq, inArray, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "./db/client.ts";
import * as schema from "./db/schema.ts";
import { scriptHash } from "./script-hash.ts";
import { SPECIALS } from "./specials.ts";
import { hasPortuguese, prepareTranscript, transcriptVersion } from "./transcript.ts";
import {
  importFileErrors,
  importScriptText,
  importedTranscript,
  matchLessons,
  measuredTimesFit,
  repairBrokenLetters,
  syncProven,
  weekOfFile,
  type ImportFile,
  type LibraryLesson,
} from "./transcript-import.ts";

const DATA_DIR = "data/transcripts";
/** Transcripts saved in one request (each is about 50 KB). */
const ROWS_AT_ONCE = 20;
/** Audio files downloaded at the same time to compare them with the checked ones. */
const PROOFS_AT_ONCE = 8;
export interface NamedImportFile {
  name: string;
  file: ImportFile;
}

/** The prepared script files, all of them or only those of one week / level / weekday. Throws on a damaged file. */
export function readImportFiles(only: { week?: number; level?: string; days?: readonly string[]; specials?: boolean } = {}): NamedImportFile[] {
  let names: string[] = [];
  try {
    names = readdirSync(join(process.cwd(), DATA_DIR)).filter((n) => n.endsWith(".json")).sort();
  } catch {
    return [];
  }
  return names
    // `specials` adds the special days' scripts (week 0): their lessons may be filed under any week and day (§22).
    .filter((n) => (only.week === undefined || weekOfFileName(n) === only.week || (only.specials && weekOfFileName(n) === 0)) && (!only.level || n.endsWith(`-${only.level}.json`)))
    .map((name) => ({ name, file: JSON.parse(readFileSync(join(process.cwd(), DATA_DIR, name), "utf8")) as ImportFile }))
    .filter(({ file }) => !only.days || file.special || only.days.includes(file.weekday))
    .map((f) => {
      const errors = importFileErrors(f.file);
      if (weekOfFile(f.file) !== weekOfFileName(f.name)) errors.push(`the file name says week ${weekOfFileName(f.name)}, its content week ${weekOfFile(f.file)}`);
      if (errors.length) throw new Error(`${f.name}: ${errors.slice(0, 5).join("; ")}`);
      return f;
    });
}

/** "week-2-monday-beginner.json" → 2; the first files ("monday-beginner.json") are Week 1; a special day's ("christmas-eve-beginner.json") have none: 0. */
export function weekOfFileName(name: string): number {
  if (SPECIALS.some((s) => name.startsWith(`${s.id}-`))) return 0;
  return Number(/^week-(\d)-/.exec(name)?.[1] ?? 1);
}

export interface ImportSummary {
  saved: number;
  retimed: number;
  /** Lessons whose sync was proven now: the uploaded file is the very file that was checked in advance (§19). */
  proven: number;
  /** Broken accented letters corrected, times unchanged. */
  repaired: number;
  kept: number;
  unmatched: number;
  ambiguous: number;
  failed: number;
}

async function sha256Of(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    return res.ok ? createHash("sha256").update(Buffer.from(await res.arrayBuffer())).digest("hex") : null;
  } catch {
    return null; // not proven now; the next import tries again
  }
}

export async function importTranscripts(
  db: Db,
  files: readonly NamedImportFile[],
  options: { log?: (line: string) => void; onlyAssetId?: string; alreadyProven?: ReadonlySet<string> } = {},
): Promise<ImportSummary> {
  const log = options.log ?? (() => {});
  const sum: ImportSummary = { saved: 0, retimed: 0, proven: 0, repaired: 0, kept: 0, unmatched: 0, ambiguous: 0, failed: 0 };
  if (files.length === 0) return sum;
  const { assets, lessonTranscripts } = schema;
  // The free database counts every byte it sends (§25): one lesson needs only the lessons of its own week and level, and
  // stored scripts are compared by their hash; a script's text is read only when it has broken letters.
  const own = options.onlyAssetId ? (await db.select({ level: assets.level, week: assets.week }).from(assets).where(eq(assets.id, options.onlyAssetId)).limit(1))[0] : undefined;
  if (options.onlyAssetId && (!own?.level || own.week === null)) return sum;
  const library: (LibraryLesson & { url: string })[] = await db
    .select({ id: assets.id, title: assets.title, kind: assets.kind, level: assets.level, days: assets.days, week: assets.week, durationSec: assets.durationSec, url: assets.blobUrl })
    .from(assets)
    .where(own?.level && own.week !== null ? and(eq(assets.kind, "lesson"), eq(assets.level, own.level), eq(assets.week, own.week)) : eq(assets.kind, "lesson"));
  const wanted = options.onlyAssetId ? [options.onlyAssetId] : library.map((l) => l.id);
  const columns = { assetId: lessonTranscripts.assetId, hash: lessonTranscripts.sourceHash, broken: sql<string | null>`case when instr(${lessonTranscripts.source}, ${"\uFFFD"}) > 0 then ${lessonTranscripts.source} end`, version: lessonTranscripts.version, proven: lessonTranscripts.syncProvenVersion };
  const existing = new Map(
    wanted.length === 0
      ? []
      : (options.onlyAssetId
          ? await db.select(columns).from(lessonTranscripts).where(inArray(lessonTranscripts.assetId, wanted))
          : await db.select(columns).from(lessonTranscripts)
        ).map((r) => [r.assetId, r] as const),
  );
  const urls = new Map(library.map((l) => [l.id, l.url]));
  // The proofs are checked together at the end, a few files at a time: a new week has 420 MP3s to download.
  const proofs: (() => Promise<void>)[] = [];
  /** Proven only when the uploaded audio is byte for byte the file whose every line was checked in advance. */
  const prove = async (assetId: string, lesson: ImportFile["lessons"][number], version: string) => {
    if (!lesson.syncProof) return;
    const sha = await sha256Of(urls.get(assetId)!);
    if (sha === null || !syncProven(lesson, sha)) {
      log(`  ! sync NOT proven for "${lesson.pdfTitle}": ${sha === null ? "the audio couldn't be read" : "the uploaded audio is not the file that was checked"}`);
      return;
    }
    await db.update(lessonTranscripts).set({ syncProvenVersion: version, syncProof: "audio" }).where(and(eq(lessonTranscripts.assetId, assetId), eq(lessonTranscripts.version, version)));
    sum.proven++;
  };

  // New transcripts are saved in groups: a new week has hundreds.
  const fresh: (typeof lessonTranscripts.$inferInsert)[] = [];
  const saveFresh = async () => {
    if (fresh.length) await db.insert(lessonTranscripts).values(fresh.splice(0)).onConflictDoNothing();
  };

  for (const { name, file } of files) {
    for (const r of matchLessons(file, library)) {
      const title = r.lesson.pdfTitle;
      if (options.onlyAssetId && (r.status !== "matched" || r.asset.id !== options.onlyAssetId)) continue;
      if (r.status === "ambiguous") {
        sum.ambiguous++;
        log(`  ? ambiguous "${title}": ${r.candidates.map((c) => `"${c.asset.title}" (${c.score.toFixed(2)})`).join(", ")}. Not saved: confirm it in ${name} → "confirmed".`);
        continue;
      }
      if (r.status === "unmatched") {
        sum.unmatched++;
        log(`  ✗ unmatched "${title}": ${r.reason}`);
        continue;
      }
      const stored = existing.get(r.asset.id);
      // Untouched earlier import (estimated times): replaced by the measured times. Studio-edited ones never match.
      const upgrade = stored !== undefined && measuredTimesFit(r.lesson, r.asset.durationSec) && stored.hash === scriptHash(importScriptText(file, r.lesson, { times: false }));
      if (stored !== undefined && !upgrade) {
        const repaired = stored.broken === null ? null : repairBrokenLetters(stored.broken, importScriptText(file, r.lesson));
        const again = repaired === null ? null : prepareTranscript(repaired, r.asset.durationSec);
        if (repaired !== null && again?.ok && again.estimated === 0) {
          // Only letters changed, no times: a sync that was proven or approved stays so.
          const version = transcriptVersion(again.lines);
          const proven = stored.proven === stored.version ? version : null;
          await db
            .update(lessonTranscripts)
            .set({ lines: again.lines, source: repaired, sourceHash: scriptHash(repaired), version, hasPortuguese: hasPortuguese(again.lines), syncProvenVersion: proven, updatedAt: new Date() })
            .where(and(eq(lessonTranscripts.assetId, r.asset.id), eq(lessonTranscripts.version, stored.version)));
          existing.set(r.asset.id, { ...stored, hash: scriptHash(repaired), broken: null, version, proven });
          sum.repaired++;
          log(`  ✎ "${title}" → ${r.asset.title}: broken letters corrected, times unchanged${proven ? ", sync still approved" : ""}`);
          continue;
        }
        sum.kept++;
        // Already imported (and unchanged) but not proven yet: check it now.
        if (stored.proven !== stored.version && r.lesson.syncProof && stored.hash === scriptHash(importScriptText(file, r.lesson))) proofs.push(() => prove(r.asset.id, r.lesson, stored.version));
        continue;
      }
      const t = importedTranscript(file, r.lesson, r.asset.durationSec);
      if (!t.ok) {
        sum.failed++;
        log(`  ✗ "${title}" → ${r.asset.title}: ${t.error}`);
        continue;
      }
      const row = {
        lines: t.lines,
        source: t.source,
        sourceHash: scriptHash(t.source),
        origin: "import" as const,
        version: transcriptVersion(t.lines),
        hasPortuguese: hasPortuguese(t.lines),
        estimatedLines: t.estimated,
        updatedAt: new Date(),
      };
      if (upgrade) await db.update(lessonTranscripts).set(row).where(eq(lessonTranscripts.assetId, r.asset.id));
      else {
        // Proven before (§26): the very same uploaded file was compared with the checked one on 24 December.
        const proven = t.estimated === 0 && options.alreadyProven?.has(r.asset.id);
        fresh.push({ assetId: r.asset.id, ...row, ...(proven ? { syncProvenVersion: row.version, syncProof: "audio" } : {}) });
        if (fresh.length >= ROWS_AT_ONCE) await saveFresh();
        if (proven) sum.proven++;
      }
      existing.set(r.asset.id, { assetId: r.asset.id, hash: scriptHash(t.source), broken: null, version: row.version, proven: null });
      if (t.estimated === 0 && !options.alreadyProven?.has(r.asset.id)) proofs.push(() => prove(r.asset.id, r.lesson, row.version));
      if (upgrade) sum.retimed++;
      else sum.saved++;
      log(`  ${upgrade ? "↻" : "✓"} "${title}" → ${r.asset.title} (${r.method}, ${t.lines.length} lines, ${t.estimated ? `${t.estimated} ESTIMATED` : "exact times"})`);
    }
  }
  await saveFresh();
  const queue = proofs.values();
  await Promise.all(Array.from({ length: PROOFS_AT_ONCE }, async () => {
    for (const check of queue) await check();
  }));
  return sum;
}
