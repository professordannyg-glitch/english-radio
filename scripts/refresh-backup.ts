// During a deploy: renews data/backup/library.json from Turso and saves the transcripts that are not in data/transcripts
// (the owner's own), so the station plays with its text even if the database stops (CLAUDE.md §25, §26).
// On any problem the backup in the repository stays as it is. The files are part of this deploy only, not of git.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { asc, eq, gte, isNotNull, or } from "drizzle-orm";
import { refreshedBackup } from "../lib/backup-refresh.ts";
import { createBackupStation, type BackupAsset, type BackupLibrary } from "../lib/backup-station.ts";
import { backupTranscriptOf } from "../lib/backup-transcripts.ts";
import { openDatabase } from "../lib/db/client.ts";
import { flushUsage } from "../lib/db-usage.ts";
import * as schema from "../lib/db/schema.ts";
import { readStationConfig } from "../lib/env.ts";
import { FILLER_MEMORY_KEY, dayClock, type PlannedSlot } from "../lib/scheduler.ts";
import { readImportFiles, type NamedImportFile } from "../lib/transcript-store.ts";
import { isWeek, weekReadiness, type TranscriptFacts, type WeekSource } from "../lib/weeks.ts";

const FILE = "data/backup/library.json";
const OWN = "data/backup/transcripts";
const log = (line: string) => console.log(`[backup] ${line}`);

async function main() {
  const { db } = openDatabase(process.env.TURSO_DATABASE_URL!, process.env.TURSO_AUTH_TOKEN);
  const { assets: a, lessonTranscripts: t, stationDays, stationWeeks, stationSettings, templateSegments } = schema;
  const old = JSON.parse(readFileSync(FILE, "utf8")) as BackupLibrary;
  const { epochUTCms } = readStationConfig();
  const today = dayClock(Date.now(), epochUTCms).dayIndex;
  const [rows, scripts, weeks, settings, days] = await Promise.all([
    db.select().from(a).where(or(isNotNull(a.week), eq(a.isStationBed, true))),
    db.select({ id: t.assetId, version: t.version, estimated: t.estimatedLines, proven: t.syncProvenVersion, portuguese: t.hasPortuguese }).from(t),
    db.select().from(stationWeeks),
    db.select().from(stationSettings).limit(1),
    db.select({ day: stationDays.dayIndex, templateId: stationDays.templateId, rotation: stationDays.rotation }).from(stationDays).where(gte(stationDays.dayIndex, today)),
  ]);
  const versions = new Map(scripts.map((s) => [s.id, s.version]));
  const bed = rows.find((r) => r.isStationBed);
  if (!bed) throw new Error("no station bed in the database");
  const assets: BackupAsset[] = rows.map((r) => ({
    id: r.id, kind: r.kind, title: r.title, artist: r.artist, durationSec: r.durationSec, weight: r.weight, level: r.level, days: r.days, week: r.week,
    url: r.blobUrl, ...(versions.has(r.id) ? { transcript: versions.get(r.id)! } : {}),
  }));
  const facts = new Map<string, TranscriptFacts>(scripts.map((s) => [s.id, { portuguese: s.portuguese, proven: s.estimated === 0 && s.proven === s.version }]));
  const planned = new Map<number, PlannedSlot[]>();
  for (const d of days) {
    // A coming day planned before §28 is planned again by the new rules, here as on the station.
    if (d.day > today && !(FILLER_MEMORY_KEY in ((d.rotation ?? {}) as object))) continue;
    const slots = await db.select().from(templateSegments).where(eq(templateSegments.templateId, d.templateId)).orderBy(asc(templateSegments.position));
    planned.set(d.day, slots.map((s) => ({ id: s.id, kind: s.kind, assetId: s.assetId, startSec: s.startSec, durationSec: s.durationSec })));
  }
  const library = refreshedBackup({
    old, assets, bedId: bed.id, today, epochUTCms, planned,
    changes: weeks.flatMap((w) => (isWeek(w.week) ? [{ dayIndex: w.dayIndex, fromSec: w.fromSec, week: w.week, source: w.source as WeekSource, reason: w.reason }] : [])),
    readinessOf: (w) => weekReadiness(w, assets, facts),
    autoDaily: settings[0]?.autoDaily ?? true,
  });
  // It must be able to play before it replaces the old one.
  const station = createBackupStation(library, epochUTCms);
  for (let d = today; d < today + 8; d++) if (!station(d)?.segments.some((s) => s.kind === "lesson")) throw new Error(`day ${d} would have no lessons`);

  // Scripts the repository doesn't have in the same version.
  const files = readImportFiles();
  const read = (only: Parameters<typeof readImportFiles>[0] = {}): NamedImportFile[] =>
    files.filter((f) => (only.week === undefined || (f.file.special ? 0 : (f.file.week ?? 1)) === only.week) && (!only.level || f.file.level === only.level) && (!only.days || f.file.special || only.days.includes(f.file.weekday)));
  const own = library.assets.filter((x) => x.transcript && backupTranscriptOf(x, read as typeof readImportFiles)?.version !== x.transcript);
  rmSync(OWN, { recursive: true, force: true });
  mkdirSync(OWN, { recursive: true });
  for (const x of own) {
    const [row] = await db.select({ version: t.version, lines: t.lines, estimatedLines: t.estimatedLines }).from(t).where(eq(t.assetId, x.id)).limit(1);
    if (row) writeFileSync(`${OWN}/${x.id}.json`, JSON.stringify(row));
  }
  writeFileSync(FILE, JSON.stringify(library));
  log(`renewed: ${library.assets.length} items, ${library.assets.filter((x) => x.transcript).length} with a transcript (${own.length} the owner's own), weeks ${library.weeks.map((w) => `${w.dayIndex}→${w.week}`).join(" ")}`);
  await flushUsage(db);
}

main().catch((error: unknown) => {
  console.error("[backup] kept as it was:", error instanceof Error ? error.message : error);
  process.exit(1);
});
