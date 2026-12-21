// Imports the lesson scripts in data/transcripts/*.json into lesson_transcripts (CLAUDE.md §18.11).
// Runs on every Vercel build from deploy-setup (after migrations) and is safe to repeat:
// - matches each script to a Library lesson of the file's level that airs on its weekday (exact, then fuzzy);
// - ambiguous and unmatched titles are only reported, never saved;
// - an existing transcript is never overwritten (Studio edits win; remove it in Studio to import again);
// - audio is never touched: it only reads assets and writes lesson_transcripts.
// Run by hand: node --env-file-if-exists=.env.local scripts/import-transcripts.ts [--dry]
// (plain Node with type stripping, so imports are relative with .ts extensions)
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { and, eq } from "drizzle-orm";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import * as schema from "../lib/db/schema.ts";
import { hasPortuguese, transcriptVersion } from "../lib/transcript.ts";
import { importFileErrors, importedTranscript, matchLessons, type ImportFile, type LibraryLesson } from "../lib/transcript-import.ts";

const DATA_DIR = "data/transcripts";

function readFiles(): { name: string; file: ImportFile }[] {
  let names: string[] = [];
  try {
    names = readdirSync(DATA_DIR).filter((n) => n.endsWith(".json")).sort();
  } catch {
    return [];
  }
  return names.map((name) => ({ name, file: JSON.parse(readFileSync(join(DATA_DIR, name), "utf8")) as ImportFile }));
}

async function main() {
  const dry = process.argv.includes("--dry");
  const files = readFiles();
  for (const { name, file } of files) {
    const errors = importFileErrors(file);
    if (errors.length) throw new Error(`${name}: ${errors.slice(0, 5).join("; ")}`);
    console.log(`[transcripts] ${name}: ${file.lessons.length} scripts (${file.level}, ${file.weekday})`);
  }
  if (dry || files.length === 0) return;

  const url = process.env.DATABASE_URL;
  if (!url) {
    console.log("[transcripts] DATABASE_URL is not set: skipping the import.");
    return;
  }
  const db = drizzle(neon(url), { schema });
  const { assets, lessonTranscripts } = schema;
  const library: LibraryLesson[] = await db
    .select({ id: assets.id, title: assets.title, kind: assets.kind, level: assets.level, days: assets.days, durationSec: assets.durationSec })
    .from(assets)
    .where(and(eq(assets.kind, "lesson")));
  const existing = new Set((await db.select({ assetId: lessonTranscripts.assetId }).from(lessonTranscripts)).map((r) => r.assetId));

  let saved = 0;
  for (const { name, file } of files) {
    for (const r of matchLessons(file, library)) {
      const title = r.lesson.pdfTitle;
      if (r.status === "ambiguous") {
        console.log(`[transcripts]   ? ambiguous "${title}": ${r.candidates.map((c) => `"${c.asset.title}" (${c.score.toFixed(2)})`).join(", ")}. Not saved: confirm it in ${name} → "confirmed".`);
        continue;
      }
      if (r.status === "unmatched") {
        console.log(`[transcripts]   ✗ unmatched "${title}": ${r.reason}`);
        continue;
      }
      if (existing.has(r.asset.id)) {
        console.log(`[transcripts]   = "${title}" → ${r.asset.title}: already has a transcript (kept)`);
        continue;
      }
      const t = importedTranscript(file, r.lesson, r.asset.durationSec);
      if (!t.ok) {
        console.log(`[transcripts]   ✗ "${title}" → ${r.asset.title}: ${t.error}`);
        continue;
      }
      await db.insert(lessonTranscripts).values({
        assetId: r.asset.id,
        lines: t.lines,
        source: t.source,
        version: transcriptVersion(t.lines),
        hasPortuguese: hasPortuguese(t.lines),
        estimatedLines: t.estimated,
        updatedAt: new Date(),
      }).onConflictDoNothing();
      existing.add(r.asset.id);
      saved++;
      console.log(`[transcripts]   ✓ "${title}" → ${r.asset.title} (${r.method}, ${t.lines.length} lines)`);
    }
  }
  console.log(`[transcripts] ✓ ${saved} new transcript(s) saved`);
}

main().catch((error: unknown) => {
  console.error("[transcripts]", error instanceof Error ? error.message : error);
  process.exit(1);
});
