// Imports the prepared lesson scripts in data/transcripts/*.json into lesson_transcripts (CLAUDE.md §18.11, §19), then
// prints what each week holds. Runs on every Vercel build from deploy-setup (after migrations) and is safe to repeat.
// The rules (never overwrite, never guess, never touch audio) live in lib/transcript-store.ts.
// Run by hand: node --env-file-if-exists=.env.local scripts/import-transcripts.ts [--dry]
// (plain Node with type stripping, so imports are relative with .ts extensions)
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { and, eq, gt, ne } from "drizzle-orm";
import * as schema from "../lib/db/schema.ts";
import { readStationConfig } from "../lib/env.ts";
import { LEVELS, WEEKDAYS, WEEKDAY_SHORT, WEEKS, dayClock, dayFits } from "../lib/scheduler.ts";
import { importTranscripts, readImportFiles } from "../lib/transcript-store.ts";

const log = (line: string) => console.log(`[transcripts] ${line}`);

async function main() {
  const files = readImportFiles();
  for (const { name, file } of files) log(`${name}: ${file.lessons.length} scripts (week ${file.week ?? 1}, ${file.level}, ${file.weekday})`);
  if (process.argv.includes("--dry") || files.length === 0) return;
  const url = process.env.DATABASE_URL;
  if (!url) {
    log("DATABASE_URL is not set: skipping the import.");
    return;
  }
  const db = drizzle(neon(url), { schema });
  const sum = await importTranscripts(db, files, { log });
  log(`✓ ${sum.saved} new transcript(s) saved, ${sum.retimed} re-timed, ${sum.proven} proven in sync, ${sum.kept} already there, ${sum.unmatched} unmatched, ${sum.ambiguous} ambiguous, ${sum.failed} failed`);

  if (sum.saved + sum.retimed + sum.proven > 0) {
    // New transcripts (or proofs) can make the next week ready: days and week decisions after today are made again.
    const today = dayClock(Date.now(), readStationConfig().epochUTCms).dayIndex;
    const future = await db.select({ templateId: schema.stationDays.templateId }).from(schema.stationDays).where(gt(schema.stationDays.dayIndex, today));
    for (const f of future) await db.delete(schema.templates).where(eq(schema.templates.id, f.templateId));
    await db.delete(schema.stationWeeks).where(and(gt(schema.stationWeeks.dayIndex, today), ne(schema.stationWeeks.source, "manual")));
  }

  // What each week holds (the only way to check it from the build log).
  const [assets, scripts, weeks] = await Promise.all([
    db.select({ id: schema.assets.id, title: schema.assets.title, kind: schema.assets.kind, level: schema.assets.level, days: schema.assets.days, week: schema.assets.week }).from(schema.assets),
    db.select({ assetId: schema.lessonTranscripts.assetId, estimated: schema.lessonTranscripts.estimatedLines }).from(schema.lessonTranscripts),
    db.select().from(schema.stationWeeks),
  ]);
  const has = new Map(scripts.map((s) => [s.assetId, s.estimated]));
  const lessons = assets.filter((a) => a.kind === "lesson");
  for (const w of WEEKS) {
    const mine = lessons.filter((a) => a.week === w);
    const kinds = (["station_id", "phrase", "music_bed"] as const).map((k) => `${assets.filter((a) => a.kind === k && a.week === w).length} ${k}`).join(", ");
    log(`Week ${w}: ${mine.length} lessons (${mine.filter((a) => has.has(a.id)).length} with a transcript, ${mine.filter((a) => (has.get(a.id) ?? 0) > 0).length} estimated), ${kinds}`);
    if (mine.length) for (const d of WEEKDAYS) log(`  ${WEEKDAY_SHORT[d]}: ${LEVELS.map((l) => `${l} ${mine.filter((a) => a.level === l && dayFits(a, d)).length}`).join(", ")}`);
  }
  const parked = lessons.filter((a) => a.week === null);
  log(`No week (kept, never airs): ${parked.length} lessons`);
  const misfiled = lessons.filter((a) => a.week !== null && LEVELS.some((l) => a.level !== l && a.title.toLowerCase().startsWith(`${l}-`)));
  log(`Lessons in a week whose title names another level: ${misfiled.length}${misfiled.length ? ` (${misfiled.map((a) => a.title).join(", ")})` : ""}`);
  log(`Active week records: ${weeks.map((w) => `day ${w.dayIndex}+${w.fromSec}s → week ${w.week} (${w.source})`).join("; ")}`);
}

main().catch((error: unknown) => {
  console.error("[transcripts]", error instanceof Error ? error.message : error);
  process.exit(1);
});
