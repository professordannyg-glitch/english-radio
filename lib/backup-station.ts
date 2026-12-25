// The station without its database (CLAUDE.md §25). When Neon refuses requests (its free plan stops when the monthly
// limit is used up), the day is programmed here from data/backup/library.json with the station's own rules. Pure and
// deterministic: every server, and so every listener, gets the same day. The database takes over again by itself.
import { HALF_HOUR_SEC, buildDay, weekdayOf, type AssetInfo, type DayWeeks, type PlannedSlot, type RotationState, type Segment } from "./scheduler.ts";
import { specialOfDay, specialOfTitle, type Special } from "./specials.ts";
import { programDay, weeksOfDay, type WeekChange } from "./weeks.ts";

export interface BackupAsset extends AssetInfo {
  url: string;
  /** Version of the lesson's prepared script (lib/backup-transcripts.ts), worked out in advance so every server agrees. */
  transcript?: string;
}

export interface BackupLibrary {
  /** The first day this backup can program; the rotation of the fillers starts there. */
  firstDay: number;
  bedId: string;
  /** Days that stay on this plan even when the database is back. */
  heldDays: number[];
  assets: BackupAsset[];
  weeks: WeekChange[];
  /** Days planned already, whole or up to `untilSec` (what aired before the database stopped, and both Christmas days). */
  aired: Record<string, { untilSec: number; slots: PlannedSlot[] }>;
}

/** The backup's day as slots of the database's own assets (same audio address), without its silence. */
export function backupSlots(day: BackupDay, idOfUrl: ReadonlyMap<string, string>): PlannedSlot[] {
  return day.segments.flatMap((s) => {
    if (s.kind === "bed") return [];
    const assetId = s.kind === "time" ? null : (idOfUrl.get(day.audio[s.assetId]?.url ?? "") ?? null);
    return s.kind !== "time" && !assetId ? [] : [{ id: s.id, kind: s.kind, assetId, startSec: s.startSec, durationSec: s.durationSec }];
  });
}

export interface BackupDay {
  segments: Segment[];
  audio: Record<string, { url: string; durationSec: number }>;
  weeks: DayWeeks;
  special: Special | null;
  /** Asset id → transcript version of the lessons that day. */
  transcripts: Record<string, string>;
}

/** Days ahead of the first one the backup will program (each day needs the ones before it). */
const MAX_DAYS = 60;

export function createBackupStation(library: BackupLibrary, epochUTCms: number): (dayIndex: number) => BackupDay | null {
  const bed = library.assets.find((a) => a.id === library.bedId);
  const of = (kind: AssetInfo["kind"]) => library.assets.filter((a) => a.kind === kind && a.id !== library.bedId);
  const byId = new Map<string, AssetInfo>(library.assets.map((a) => [a.id, a]));
  const urls = new Map(library.assets.map((a) => [a.id, a.url]));
  const planned = new Map<number, { slots: PlannedSlot[]; rotation: RotationState }>();

  const plan = (dayIndex: number): { slots: PlannedSlot[]; rotation: RotationState } => {
    const known = planned.get(dayIndex);
    if (known) return known;
    const rotation = dayIndex > library.firstDay ? plan(dayIndex - 1).rotation : {};
    const aired = library.aired[String(dayIndex)];
    const result = programDay(
      {
        dayIndex,
        epochUTCms,
        lessons: of("lesson"),
        stationIds: of("station_id"),
        phrases: of("phrase"),
        quotes: of("quote"),
        bed: bed!,
        rotation,
        timeCheck: true,
        ...(aired ? { keep: aired.slots, fromSec: Math.ceil(aired.untilSec / HALF_HOUR_SEC) * HALF_HOUR_SEC } : {}),
      },
      weeksOfDay(library.weeks, dayIndex),
    );
    // Slot ids may be random: positions are the same on every server.
    const day = { slots: result.slots.map((s, i) => ({ ...s, id: `backup-${dayIndex}-${i}` })), rotation: result.rotation };
    planned.set(dayIndex, day);
    return day;
  };

  return (dayIndex) => {
    if (!bed || dayIndex < library.firstDay || dayIndex > library.firstDay + MAX_DAYS) return null;
    const weeks = weeksOfDay(library.weeks, dayIndex);
    const segments = buildDay(plan(dayIndex).slots, byId, bed, weekdayOf(dayIndex, epochUTCms), weeks, specialOfDay(dayIndex, epochUTCms));
    const special = segments.map((s) => (s.kind === "lesson" ? specialOfTitle(s.title) : null)).find((s) => s !== null) ?? null;
    if (!segments.some((s) => s.kind === "lesson")) return null;
    const audio: BackupDay["audio"] = {};
    for (const id of new Set([bed.id, ...segments.map((s) => s.assetId)])) {
      const url = urls.get(id);
      if (url) audio[id] = { url, durationSec: byId.get(id)!.durationSec };
    }
    const scripts = new Map(library.assets.map((a) => [a.id, a.transcript]));
    const transcripts = Object.fromEntries([...new Set(segments.map((s) => s.assetId))].flatMap((id) => (scripts.get(id) ? [[id, scripts.get(id)!]] : [])));
    return { segments, audio, weeks, special, transcripts };
  };
}
