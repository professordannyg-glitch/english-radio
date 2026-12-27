// Auto-programmed days with shuffle-bag rotation that carries across midnight (CLAUDE.md §14). Server only.
import { and, asc, desc, eq, gt, inArray, lt } from "drizzle-orm";
import { backupDay } from "@/lib/backup-day";
import { backupSlots } from "@/lib/backup-station";
import { getDb, schema } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import {
  DAY_SEC,
  FILLER_MEMORY_KEY,
  HALF_HOUR_SEC,
  dayClock,
  fillerMemory,
  type AssetInfo,
  type AutoProgramInput,
  type PlannedSlot,
  type RotationState,
} from "@/lib/scheduler";
import { dropFutureDecisions, ensureWeekChanges } from "@/lib/week-state";
import { programDay, weeksOfDay, type WeekChange } from "@/lib/weeks";

type Library = Omit<AutoProgramInput, "dayIndex" | "rotation" | "keep" | "fromSec" | "week">;
type AssetRow = typeof schema.assets.$inferSelect;

/** Days nobody requested still advance the rotation, up to this many (older gaps start from the last known state). */
const MAX_CATCH_UP_DAYS = 60;
const CHUNK = 1000;

export function toAssetInfo(a: Pick<AssetRow, "id" | "kind" | "title" | "artist" | "durationSec" | "weight" | "level" | "days" | "week">): AssetInfo {
  return { id: a.id, kind: a.kind, title: a.title, artist: a.artist, durationSec: a.durationSec, weight: a.weight, level: a.level, days: a.days, week: a.week };
}

export async function autoDailyEnabled(): Promise<boolean> {
  const [row] = await getDb().select({ autoDaily: schema.stationSettings.autoDaily }).from(schema.stationSettings).limit(1);
  return row?.autoDaily ?? true;
}

async function loadLibrary(): Promise<Library | null> {
  const a = schema.assets;
  const rows = await getDb()
    .select({ id: a.id, kind: a.kind, title: a.title, artist: a.artist, durationSec: a.durationSec, weight: a.weight, level: a.level, days: a.days, week: a.week, isStationBed: a.isStationBed })
    .from(a);
  const bedRow = rows.find((a) => a.isStationBed);
  if (!bedRow) return null;
  const of = (kind: AssetRow["kind"]) => rows.filter((a) => a.kind === kind && !a.isStationBed).map(toAssetInfo);
  return {
    lessons: of("lesson"),
    stationIds: of("station_id"),
    phrases: of("phrase"),
    musicBeds: of("music_bed"),
    quotes: of("quote"),
    bed: toAssetInfo(bedRow),
    timeCheck: true, // the live time announcement at :00 and :30 (§20)
    epochUTCms: serverEnv.station().epochUTCms, // each day's weekday picks its lesson pools (§16)
  };
}

/** Raised when the programming rules change: a stored day with an older number is programmed again from the next hour.
 * Kept inside the stored rotation, where no pool reads it. 1 = live time announcements (§20),
 * 2 = special days (§22), 3 = a special never plays a lesson twice in one hour, 4 = strict rotation on special days and
 * no quick repeat when a new round begins (§17, §22), 5 = choir songs instead of music beds on special days (§22), 6 = the four levels planned together on special days, the same carol kept apart (§22), 7 = quotes instead of songs on special days too (§22, §24), 8 = one filler at a time, never at the same clock time two days running (§28). Days before 24 December 2026 are never touched. */
const RULES_KEY = "_rules";
const RULES_VERSION = 8;
const withRules = (rotation: RotationState): RotationState => ({ ...rotation, [RULES_KEY]: { cycle: RULES_VERSION, played: [] } });
const rulesOf = (rotation: unknown) => (rotation as RotationState | null)?.[RULES_KEY]?.cycle ?? 0;

async function loadSlots(templateId: string): Promise<PlannedSlot[]> {
  const rows = await getDb()
    .select()
    .from(schema.templateSegments)
    .where(eq(schema.templateSegments.templateId, templateId))
    .orderBy(asc(schema.templateSegments.position));
  return rows.map((r) => ({ id: r.id, kind: r.kind, assetId: r.assetId, startSec: r.startSec, durationSec: r.durationSec }));
}

/** Rotation at the start of `dayIndex`: the stored end state of the latest earlier day, advanced through any skipped days. */
async function startRotation(dayIndex: number, library: Library, changes: readonly WeekChange[]): Promise<RotationState> {
  const [prev] = await getDb()
    .select({ dayIndex: schema.stationDays.dayIndex, rotation: schema.stationDays.rotation, templateId: schema.stationDays.templateId })
    .from(schema.stationDays)
    .where(lt(schema.stationDays.dayIndex, dayIndex))
    .orderBy(desc(schema.stationDays.dayIndex))
    .limit(1);
  if (!prev) return {};
  const from = Math.max(prev.dayIndex + 1, dayIndex - MAX_CATCH_UP_DAYS);
  // Skipped days advance with the week that was active on each of them (§19).
  let state = prev.rotation as RotationState;
  // A day stored before §28 didn't note which fillers aired when: read them from its own slots.
  if (state[FILLER_MEMORY_KEY]?.cycle !== prev.dayIndex) {
    const fillers = [...library.stationIds, ...library.phrases, ...(library.quotes ?? [])];
    state = { ...state, [FILLER_MEMORY_KEY]: fillerMemory(await loadSlots(prev.templateId), prev.dayIndex, fillers) };
  }
  for (let d = from; d < dayIndex; d++) state = programDay({ ...library, dayIndex: d, rotation: state }, weeksOfDay(changes, d)).rotation;
  return state;
}

function segmentRows(templateId: string, slots: readonly PlannedSlot[]) {
  return slots.map((s, position) => ({ templateId, position, kind: s.kind, assetId: s.assetId, startSec: s.startSec, durationSec: s.durationSec }));
}

const storeRotation = ({ dayIndex, rotation }: { dayIndex: number; rotation: RotationState }) =>
  getDb().update(schema.stationDays).set({ rotation: withRules(rotation), updatedAt: new Date() }).where(eq(schema.stationDays.dayIndex, dayIndex));

/** Replaces a template's slots in one atomic batch. With `day`, that day's rotation is stored in the same batch, so a
 * stored day and its rules number can never disagree. */
async function replaceSlots(templateId: string, slots: readonly PlannedSlot[], day?: { dayIndex: number; rotation: RotationState }) {
  const db = getDb();
  const rows = segmentRows(templateId, slots);
  const inserts = [];
  for (let i = 0; i < rows.length; i += CHUNK) inserts.push(db.insert(schema.templateSegments).values(rows.slice(i, i + CHUNK)));
  await db.batch([db.delete(schema.templateSegments).where(eq(schema.templateSegments.templateId, templateId)), ...inserts, ...(day ? [storeRotation(day)] : [])]);
}

async function assetIdsByUrl(): Promise<Map<string, string>> {
  const rows = await getDb().select({ id: schema.assets.id, url: schema.assets.blobUrl }).from(schema.assets);
  return new Map(rows.map((r) => [r.url, r.id]));
}

/** What airs today before auto mode takes over: the default template's slots before the next hour, so the switch is clean. */
async function currentDefaultSlots(): Promise<PlannedSlot[]> {
  const [def] = await getDb()
    .select({ id: schema.templates.id })
    .from(schema.templates)
    .where(and(eq(schema.templates.isDefault, true), eq(schema.templates.isOverride, false)))
    .limit(1);
  return def ? loadSlots(def.id) : [];
}

/**
 * The template id of auto day `dayIndex`, programming and storing it once if needed (the same for every listener).
 * Returns null when there is no station bed yet, or for a past day that was never programmed.
 */
export async function ensureAutoDay(dayIndex: number, nowUTCms = Date.now()): Promise<string | null> {
  const db = getDb();
  const [existing] = await db
    .select({ templateId: schema.stationDays.templateId, rotation: schema.stationDays.rotation })
    .from(schema.stationDays)
    .where(eq(schema.stationDays.dayIndex, dayIndex))
    .limit(1);
  const clock = dayClock(nowUTCms, serverEnv.station().epochUTCms);
  if (existing && (rulesOf(existing.rotation) >= RULES_VERSION || dayIndex < clock.dayIndex)) return existing.templateId;
  if (existing && dayIndex === clock.dayIndex) {
    // Today was programmed with older rules: the rest of it (from the next :00 or :30) follows the new ones.
    // Several servers may do this at the same moment and one then fails: the stored day is complete, so it airs. Never off air.
    try {
      await replanAutoDays(nowUTCms, HALF_HOUR_SEC);
    } catch (error) {
      console.warn("[auto-days] today was re-planned by another server:", error instanceof Error ? error.message : error);
    }
    return existing.templateId;
  }
  // A future day with older rules is dropped and programmed again below.
  if (existing) await db.delete(schema.templates).where(eq(schema.templates.id, existing.templateId));

  if (dayIndex < clock.dayIndex) return null; // never rewrite the past
  // Days are programmed in order: tomorrow must start from today's END rotation, so today is stored first.
  // (The player asks for today and tomorrow at the same moment; without this, tomorrow started a fresh cycle.)
  if (dayIndex > clock.dayIndex) await ensureAutoDay(dayIndex - 1, nowUTCms);
  const library = await loadLibrary();
  if (!library) return null;

  const changes = await ensureWeekChanges(dayIndex);
  const rotation = await startRotation(dayIndex, library, changes);
  let keep: PlannedSlot[] = [];
  let fromSec = 0;
  if (dayIndex === clock.dayIndex) {
    // Switching to auto mode mid-day: keep what is airing until the top of the next hour.
    fromSec = Math.min(DAY_SEC, (Math.floor(clock.secondsOfDay / 3600) + 1) * 3600);
    // Or the database was away until now: then the backup (§25) was on air, and what it played counts today.
    const backup = backupDay(dayIndex);
    const onAir = backup ? backupSlots(backup, await assetIdsByUrl()) : [];
    keep = (onAir.some((s) => s.kind === "lesson") ? onAir : await currentDefaultSlots()).filter((s) => s.startSec < fromSec);
    if (keep.length === 0) fromSec = 0;
  }
  const result = programDay({ ...library, dayIndex, rotation, keep, fromSec }, weeksOfDay(changes, dayIndex));

  const [template] = await db
    .insert(schema.templates)
    .values({ name: `Auto day ${dayIndex}`, isOverride: true })
    .returning({ id: schema.templates.id });
  if (!template) return null;
  await replaceSlots(template.id, result.slots);
  const [won] = await db
    .insert(schema.stationDays)
    .values({ dayIndex, templateId: template.id, rotation: withRules(result.rotation) })
    .onConflictDoNothing({ target: schema.stationDays.dayIndex })
    .returning({ templateId: schema.stationDays.templateId });
  if (won) return won.templateId;
  // Another server programmed this day at the same moment: use theirs.
  await db.delete(schema.templates).where(eq(schema.templates.id, template.id));
  const [winner] = await db
    .select({ templateId: schema.stationDays.templateId })
    .from(schema.stationDays)
    .where(eq(schema.stationDays.dayIndex, dayIndex))
    .limit(1);
  return winner?.templateId ?? null;
}

/**
 * After a Library change (upload, edit, delete): future auto days are dropped (they re-program with the new
 * library), and today is re-planned from the next hour, so new lessons air soon and deleted ones are gone.
 * What already aired and the current hour stay as they are, so nobody hears a jump. The next Monday's week decision is
 * also made again (§19). Call it after anything that changes the Library, a transcript, an approval or the week.
 */
export async function replanAutoDays(nowUTCms = Date.now(), stepSec = 3600): Promise<void> {
  const db = getDb();
  const clock = dayClock(nowUTCms, serverEnv.station().epochUTCms);
  const future = await db
    .select({ templateId: schema.stationDays.templateId })
    .from(schema.stationDays)
    .where(gt(schema.stationDays.dayIndex, clock.dayIndex));
  await dropFutureDecisions(clock.dayIndex);
  if (future.length) await db.delete(schema.templates).where(inArray(schema.templates.id, future.map((f) => f.templateId)));

  const [today] = await db
    .select({ templateId: schema.stationDays.templateId })
    .from(schema.stationDays)
    .where(eq(schema.stationDays.dayIndex, clock.dayIndex))
    .limit(1);
  if (!today) return;
  const planned = await loadSlots(today.templateId);
  let fromSec = (Math.floor(clock.secondsOfDay / stepSec) + 1) * stepSec;
  // Never cut a lesson that runs past :30: then the change waits for the hour.
  if (planned.some((s) => s.startSec < fromSec && s.startSec + s.durationSec > fromSec + 0.5)) fromSec = Math.ceil(fromSec / 3600) * 3600;
  if (fromSec >= DAY_SEC) return;
  const library = await loadLibrary();
  if (!library) return;
  const changes = await ensureWeekChanges(clock.dayIndex);
  const rotation = await startRotation(clock.dayIndex, library, changes);
  const result = programDay({ ...library, dayIndex: clock.dayIndex, rotation, keep: planned, fromSec }, weeksOfDay(changes, clock.dayIndex));
  await replaceSlots(today.templateId, result.slots, { dayIndex: clock.dayIndex, rotation: result.rotation });
}

/** Turns daily auto-programming on or off (single settings row). */
export async function setAutoDailySetting(autoDaily: boolean): Promise<void> {
  await getDb()
    .insert(schema.stationSettings)
    .values({ id: 1, autoDaily })
    .onConflictDoUpdate({ target: schema.stationSettings.id, set: { autoDaily } });
}
