"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { requireAdmin } from "@/lib/auth";
import { replanAutoDays } from "@/lib/auto-days";
import { getDb, schema } from "@/lib/db";
import { parseWeek } from "@/lib/library";
import { WEEKDAYS, dayFits } from "@/lib/scheduler";
import { scriptHash } from "@/lib/script-hash";
import { SCHEDULE_TAG } from "@/lib/station";
import { retimeScript } from "@/lib/sync-approval";
import { MAX_TRANSCRIPT_LINES, hasPortuguese, prepareTranscript, transcriptVersion } from "@/lib/transcript";
import { importFileErrors, importedTranscript, type ImportLesson } from "@/lib/transcript-import";
import { TRANSCRIPT_TAG } from "@/lib/transcripts";
import { lookUpPortuguese } from "@/lib/translation-memory";

type Failure = { ok: false; error: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_KEYS = 20_000;
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;

/** Portuguese the station already has for these sentences. */
export async function knownPortuguese(keys: string[]): Promise<Record<string, string>> {
  await requireAdmin();
  if (!Array.isArray(keys) || keys.length > MAX_KEYS || !keys.every((k) => typeof k === "string" && k.length <= 12)) return {};
  return lookUpPortuguese(keys);
}

export interface ImportedLine {
  speaker: string;
  en: string;
  pt: string;
  pause: "repeat" | "answer" | null;
  startSec: number;
  why: string[];
  options: number[];
}
export interface ImportedLessonInput {
  assetId: string;
  /** The audio the lines were timed on. */
  url: string;
  week: number;
  /** Name of the PDF. */
  source: string;
  title: string;
  lines: ImportedLine[];
  /** The owner asked to do a lesson again that already has a transcript. */
  replace: boolean;
}

/**
 * Saves one lesson of a Studio import (§21), never approved: it doesn't count as Ready until the owner approves its sync.
 * No page is refreshed here (a week has hundreds of lessons); finishImport does it once.
 */
export async function saveImportedLesson(input: ImportedLessonInput): Promise<{ ok: true; saved: boolean } | Failure> {
  await requireAdmin();
  const week = parseWeek(input?.week);
  if (!week || !UUID.test(input.assetId) || !text(input.title, 300) || !text(input.source, 300) || !Array.isArray(input.lines) || input.lines.length > MAX_TRANSCRIPT_LINES) {
    return { ok: false, error: "This lesson's data is damaged. Import the PDF again." };
  }
  const { assets, lessonTranscripts: t } = schema;
  const db = getDb();
  const [asset] = await db
    .select({ kind: assets.kind, level: assets.level, days: assets.days, week: assets.week, url: assets.blobUrl, durationSec: assets.durationSec, stored: t.version })
    .from(assets)
    .leftJoin(t, eq(t.assetId, assets.id))
    .where(eq(assets.id, input.assetId))
    .limit(1);
  if (!asset || asset.kind !== "lesson" || !asset.level) return { ok: false, error: "That lesson is no longer in the Library." };
  if (asset.week !== week) return { ok: false, error: `That lesson is not in Week ${week} any more.` };
  if (asset.url !== input.url) return { ok: false, error: "The audio changed while it was being timed. Reload the page and import it again." };
  if (asset.stored && !input.replace) return { ok: true, saved: false };

  const lines = input.lines.filter((l) => l && text(l.speaker, 80) && text(l.en, 5_000) && text(l.pt, 8_000) && typeof l.startSec === "number");
  if (lines.length !== input.lines.length) return { ok: false, error: "Some lines have no English, Portuguese or time." };
  const lesson: ImportLesson = {
    pdfTitle: input.title.replace(/\s+/g, " "),
    audio: null,
    audioDurationSec: asset.durationSec,
    lines: lines.map((l) => ({
      speaker: l.speaker,
      en: l.en.replace(/\s+/g, " "),
      pt: l.pt.replace(/\s+/g, " "),
      pause: l.pause === "repeat" || l.pause === "answer" ? l.pause : null,
      startSec: l.startSec,
    })),
  };
  const file = { source: input.source.replace(/\s+/g, " "), level: asset.level, weekday: WEEKDAYS.find((d) => dayFits(asset, d)) ?? "mon", week, lessons: [lesson] };
  const problems = importFileErrors(file);
  if (problems.length) return { ok: false, error: problems[0]! };
  const made = importedTranscript(file, lesson, asset.durationSec);
  if (!made.ok) return made;
  if (made.estimated || made.lines.length !== lines.length) return { ok: false, error: "The script couldn't be stored line by line. Add it by hand in the editor." };
  const row = {
    lines: made.lines,
    source: made.source,
    sourceHash: scriptHash(made.source),
    origin: null,
    version: transcriptVersion(made.lines),
    hasPortuguese: hasPortuguese(made.lines),
    estimatedLines: 0,
    doubts: lines.flatMap((l, line) =>
      Array.isArray(l.why) && l.why.length
        ? [{ line, why: l.why.map(String).join("; ").slice(0, 300), options: (Array.isArray(l.options) ? l.options : []).filter((o) => Number.isFinite(o)).slice(0, 5) }]
        : [],
    ),
    syncProvenVersion: null,
    syncProof: null,
    updatedAt: new Date(),
  };
  const insert = db.insert(t).values({ assetId: input.assetId, ...row });
  const done = await (input.replace ? insert.onConflictDoUpdate({ target: t.assetId, set: row }) : insert.onConflictDoNothing()).returning({ id: t.assetId });
  return { ok: true, saved: done.length > 0 };
}

/** After an import: the weeks' readiness is decided again and the pages and players see the new transcripts. */
export async function finishImport(): Promise<{ ok: true }> {
  await requireAdmin();
  await refresh();
  return { ok: true };
}

async function refresh() {
  await replanAutoDays(); // the next week's readiness may have changed (§19)
  revalidatePath("/studio", "layout");
  revalidateTag(TRANSCRIPT_TAG);
  revalidateTag(SCHEDULE_TAG);
}

/** The stored script, only if it is still the version the owner was listening to. */
async function heard(assetId: string, version: string) {
  if (!UUID.test(assetId) || typeof version !== "string") return null;
  const { assets, lessonTranscripts: t } = schema;
  const [row] = await getDb()
    .select({ source: t.source, version: t.version, doubts: t.doubts, durationSec: assets.durationSec })
    .from(t)
    .innerJoin(assets, eq(assets.id, t.assetId))
    .where(and(eq(t.assetId, assetId), eq(t.version, version)))
    .limit(1);
  return row ?? null;
}
const CHANGED: Failure = { ok: false, error: "This transcript changed since you opened it. Reload the page and listen again." };

/** The owner picked another start for one line (a moment of the audio). Not approved yet. */
export async function setLineStart(input: { assetId: string; version: string; line: number; startSec: number }): Promise<{ ok: true; message: string } | Failure> {
  await requireAdmin();
  const row = await heard(input.assetId, input.version);
  if (!row) return CHANGED;
  if (!Number.isInteger(input.line) || input.line < 0 || !Number.isFinite(input.startSec) || input.startSec < 0) return { ok: false, error: "That time isn't valid." };
  const next = retimeScript(row.source, { line: { index: input.line, startSec: input.startSec } });
  if (!next.ok) return next;
  const prepared = prepareTranscript(next.source, row.durationSec);
  if (!prepared.ok) return prepared;
  const t = schema.lessonTranscripts;
  const done = await getDb()
    .update(t)
    .set({
      lines: prepared.lines, source: next.source, sourceHash: scriptHash(next.source), origin: null, version: transcriptVersion(prepared.lines), estimatedLines: prepared.estimated,
      doubts: row.doubts.filter((d) => d.line !== input.line), syncProvenVersion: null, syncProof: null, updatedAt: new Date(),
    })
    .where(and(eq(t.assetId, input.assetId), eq(t.version, input.version)))
    .returning({ id: t.assetId });
  if (!done.length) return CHANGED;
  await refresh();
  return { ok: true, message: "Time saved. Play that part again to check it." };
}

/** "Approve sync": the owner listened; every line moves by `moveSec` first, if they set an offset. */
export async function approveSync(input: { assetId: string; version: string; moveSec: number }): Promise<{ ok: true; message: string } | Failure> {
  await requireAdmin();
  const row = await heard(input.assetId, input.version);
  if (!row) return CHANGED;
  if (!Number.isFinite(input.moveSec)) return { ok: false, error: "The offset must be a number of seconds." };
  const next = retimeScript(row.source, { moveSec: input.moveSec });
  if (!next.ok) return next;
  const prepared = prepareTranscript(next.source, row.durationSec);
  if (!prepared.ok) return prepared;
  if (prepared.estimated) return { ok: false, error: "This transcript has estimated times, so its sync can't be exact yet." };
  const t = schema.lessonTranscripts;
  // Without an offset the stored lines stay exactly as they were heard.
  const moved = input.moveSec !== 0 ? { lines: prepared.lines, source: next.source, sourceHash: scriptHash(next.source), version: transcriptVersion(prepared.lines) } : {};
  const done = await getDb()
    .update(t)
    .set({ ...moved, syncProvenVersion: moved.version ?? sql`${t.version}`, syncProof: "owner", origin: null, doubts: [], updatedAt: new Date() })
    .where(and(eq(t.assetId, input.assetId), eq(t.version, input.version), eq(t.estimatedLines, 0)))
    .returning({ id: t.assetId });
  if (!done.length) return { ok: false, error: "This transcript has estimated times, so its sync can't be exact yet." };
  await refresh();
  return { ok: true, message: "Sync approved. This lesson is ready." };
}
