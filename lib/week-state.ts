// The active week, stored and decided once for every listener (CLAUDE.md §19). Server only.
import { asc, gt, gte, and, ne, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { WEEKS, type AssetInfo, type DayWeeks, type Week } from "@/lib/scheduler";
import { isWeek, missingMondays, weekReadiness, weeksOfDay, type TranscriptFacts, type WeekChange, type WeekReadiness, type WeekSource } from "@/lib/weeks";

export async function loadWeekChanges(): Promise<WeekChange[]> {
  const rows = await getDb().select().from(schema.stationWeeks).orderBy(asc(schema.stationWeeks.dayIndex), asc(schema.stationWeeks.fromSec));
  return rows.flatMap((r) => (isWeek(r.week) ? [{ dayIndex: r.dayIndex, fromSec: r.fromSec, week: r.week, source: r.source as WeekSource, reason: r.reason }] : []));
}

/** Every week's readiness, from the Library and its transcripts. */
export async function loadReadiness(): Promise<Record<Week, WeekReadiness>> {
  const db = getDb();
  const { assets, lessonTranscripts: t } = schema;
  const [rows, scripts] = await Promise.all([
    db
      .select({
        id: assets.id, kind: assets.kind, title: assets.title, artist: assets.artist, durationSec: assets.durationSec,
        weight: assets.weight, level: assets.level, days: assets.days, week: assets.week,
      })
      .from(assets)
      .where(eq(assets.isStationBed, false)),
    db.select({ id: t.assetId, version: t.version, proven: t.syncProvenVersion, estimated: t.estimatedLines, portuguese: t.hasPortuguese }).from(t),
  ]);
  const facts = new Map<string, TranscriptFacts>(scripts.map((s) => [s.id, { portuguese: s.portuguese, proven: s.estimated === 0 && s.proven === s.version }]));
  const infos: AssetInfo[] = rows;
  return Object.fromEntries(WEEKS.map((w) => [w, weekReadiness(w, infos, facts)])) as Record<Week, WeekReadiness>;
}

async function autoDaily(): Promise<boolean> {
  const [row] = await getDb().select({ on: schema.stationSettings.autoDaily }).from(schema.stationSettings).limit(1);
  return row?.on ?? true;
}

/**
 * The week changes up to `dayIndex`, deciding any Monday that has no decision yet. The first request to reach a Monday
 * stores the decision, so every listener gets the same week. Tomorrow's decision is made again whenever the Library,
 * a transcript or a sync proof changes (dropFutureDecisions).
 */
export async function ensureWeekChanges(dayIndex: number): Promise<WeekChange[]> {
  const changes = await loadWeekChanges();
  const { epochUTCms } = serverEnv.station();
  // Cheap check first: the Library is read only when a Monday really needs deciding.
  if (missingMondays(changes, dayIndex, epochUTCms, () => ({ ready: true, blockers: [] })).length === 0) return changes;
  const [readiness, auto] = await Promise.all([loadReadiness(), autoDaily()]);
  const added = missingMondays(changes, dayIndex, epochUTCms, (w) => readiness[w], auto);
  await getDb()
    .insert(schema.stationWeeks)
    .values(added.map((c) => ({ dayIndex: c.dayIndex, fromSec: c.fromSec, week: c.week, source: c.source, reason: c.reason ?? null })))
    .onConflictDoNothing();
  return loadWeekChanges(); // another server may have decided first: everyone uses what is stored
}

export async function weeksForDay(dayIndex: number): Promise<DayWeeks> {
  return weeksOfDay(await ensureWeekChanges(dayIndex), dayIndex);
}

/** Forgets automatic decisions after today, so they are made again with the current Library. Manual choices stay. */
export async function dropFutureDecisions(todayIndex: number): Promise<void> {
  await getDb()
    .delete(schema.stationWeeks)
    .where(and(gt(schema.stationWeeks.dayIndex, todayIndex), ne(schema.stationWeeks.source, "manual")));
}

/** The owner's choice: `week` is active from this moment, replacing any later record. */
export async function storeManualWeek(week: Week, dayIndex: number, fromSec: number): Promise<void> {
  const db = getDb();
  const w = schema.stationWeeks;
  await db.batch([
    db.delete(w).where(gt(w.dayIndex, dayIndex)),
    db.delete(w).where(and(eq(w.dayIndex, dayIndex), gte(w.fromSec, fromSec))),
    db.insert(w).values({ dayIndex, fromSec, week, source: "manual", reason: null }),
  ]);
}
