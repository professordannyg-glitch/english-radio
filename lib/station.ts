// The airable day, built once per day and cached, so listener traffic never wakes the database.
import { createHash } from "node:crypto";
import { unstable_cache } from "next/cache";
import { after } from "next/server";
import { and, asc, eq, inArray } from "drizzle-orm";
import { autoDailyEnabled, ensureAutoDay } from "@/lib/auto-days";
import { backupDay, isHeldDay } from "@/lib/backup-day";
import { getDb, schema } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { keepCopy, lastCopy } from "@/lib/last-good";
import { withPauseSound } from "@/lib/pause-sound";
import { TIME_CHECK_ID, TIME_CHECK_SEC, buildDay, weekdayOf, type AssetInfo, type DayWeeks, type PlannedSlot, type Segment } from "@/lib/scheduler";
import { specialOfDay, specialOfTitle, type Special } from "@/lib/specials";
import { attachTranscripts } from "@/lib/transcript";
import { getTranscript, transcriptVersions } from "@/lib/transcripts";
import { weeksForDay } from "@/lib/week-state";

/** The station chime (app/audio/time-chime). The number changes with the sound: browsers keep the file for a year. */
export const TIME_CHIME_URL = "/audio/time-chime?v=1";

export const SCHEDULE_TAG = "schedule";

export interface StationAudio {
  url: string;
  durationSec: number;
}

/** Everything a listener's browser needs to play a day on its own. */
export interface DaySchedule {
  dayIndex: number;
  version: string;
  segments: Segment[];
  audio: Record<string, StationAudio>;
  /** The active week through this day (§19), shown on the player as "Week 1 of 4". */
  weeks: DayWeeks;
  /** Asset id → transcript version, for assets of this day that have a live transcript (§18). Never affects playback. */
  transcripts: Record<string, string>;
  /** The special on air this day (§22): its name and greeting are shown on the player. */
  special: Special | null;
}

export interface PlayerSchedule extends DaySchedule {
  nextDayFirst: Segment | null;
}

/** Thrown (never cached) while nothing is programmed, so the first saved programme shows up at once. */
class NotProgrammedError extends Error {}

async function buildSchedule(dayIndex: number): Promise<DaySchedule> {
  const db = getDb();
  const { assets, templates, templateSegments, dayOverrides } = schema;

  const [override] = await db
    .select({ templateId: dayOverrides.templateId })
    .from(dayOverrides)
    .where(eq(dayOverrides.dayIndex, dayIndex))
    .limit(1);
  // A held day (§25) keeps the plan listeners already follow; the database only adds the transcripts.
  const held = isHeldDay(dayIndex) ? backupSchedule(dayIndex) : null;
  if (held && !override) return withVersion({ ...held, transcripts: attachTranscripts(held, await transcriptVersions(held.segments.map((s) => s.assetId).filter((id) => id !== TIME_CHECK_ID))).transcripts });
  // Priority: a today-only override → the auto-programmed day (shuffle-bag rotation) → the default template.
  let templateId = override?.templateId;
  if (!templateId && (await autoDailyEnabled())) templateId = (await ensureAutoDay(dayIndex)) ?? undefined;
  if (!templateId) {
    const [def] = await db
      .select({ id: templates.id })
      .from(templates)
      .where(and(eq(templates.isDefault, true), eq(templates.isOverride, false)))
      .limit(1);
    templateId = def?.id;
  }
  const [bedRow] = await db.select().from(assets).where(eq(assets.isStationBed, true)).limit(1);
  if (!templateId || !bedRow) throw new NotProgrammedError("nothing is programmed yet");

  const rows = await db
    .select()
    .from(templateSegments)
    .where(eq(templateSegments.templateId, templateId))
    .orderBy(asc(templateSegments.position));
  const ids = [...new Set(rows.map((r) => r.assetId).filter((id): id is string => id !== null))];
  const used = ids.length ? await db.select().from(assets).where(inArray(assets.id, ids)) : [];

  const toInfo = (a: typeof bedRow): AssetInfo => ({
    id: a.id,
    kind: a.kind,
    title: a.title,
    artist: a.artist,
    durationSec: a.durationSec,
    weight: a.weight,
    level: a.level,
    days: a.days,
    week: a.week,
  });
  const slots: PlannedSlot[] = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    assetId: r.assetId,
    startSec: r.startSec,
    durationSec: r.durationSec,
  }));
  // The weekday guard (§16): a lesson booked for other weekdays airs the bed, even in a hand-made template.
  const weekday = weekdayOf(dayIndex, serverEnv.station().epochUTCms);
  // The week guard (§19): audio of another week, or of no week, airs the bed.
  const weeks = await weeksForDay(dayIndex);
  const segments = buildDay(slots, new Map(used.map((a) => [a.id, toInfo(a)])), toInfo(bedRow), weekday, weeks, specialOfDay(dayIndex, serverEnv.station().epochUTCms));
  const special = segments.map((s) => (s.kind === "lesson" ? specialOfTitle(s.title) : null)).find((s) => s !== null) ?? null;

  const audio: Record<string, StationAudio> = {};
  for (const a of [bedRow, ...used]) audio[a.id] = { url: a.blobUrl, durationSec: a.durationSec };
  // The live time announcement (§20): a chime, then room for the player to speak the time.
  if (segments.some((s) => s.kind === "time")) audio[TIME_CHECK_ID] = { url: TIME_CHIME_URL, durationSec: TIME_CHECK_SEC };
  // Transcripts ride along as versions only (the lines come from /api/transcript); {} if anything fails.
  const { transcripts } = attachTranscripts({ segments }, await transcriptVersions(ids));
  return withVersion(withPauseSound({ dayIndex, segments, audio, weeks, transcripts, special }));
}

/** The version is a hash of what airs, so any change to the day (a save, a retag, a delete) gives a new version and
 * every listener refetches within one sync; an unchanged day keeps its CDN-cached copy. */
function withVersion({ dayIndex, segments, audio, weeks, transcripts, special }: Omit<DaySchedule, "version">): DaySchedule {
  const hash = createHash("sha256").update(JSON.stringify({ segments, audio, transcripts, weeks, special })).digest("base64url").slice(0, 16);
  return { dayIndex, version: `${dayIndex}-${hash}`, segments, audio, weeks, transcripts, special };
}

// Without the database (§25): the day comes from the backup library. Built once per day and server.
const backupDays = new Map<number, DaySchedule | null>();
/** After a failure the database is left alone this long, so listeners don't wait for it on every request. */
const DB_RETRY_MS = 60_000;
let dbDownUntil = 0;

/** True while this server leaves the database alone after a failure. */
export const databaseDown = () => Date.now() < dbDownUntil;

function backupSchedule(dayIndex: number): DaySchedule | null {
  const known = backupDays.get(dayIndex);
  if (known !== undefined) return known;
  let day: DaySchedule | null = null;
  try {
    const built = backupDay(dayIndex);
    if (built) {
      const audio = { ...built.audio, [TIME_CHECK_ID]: { url: TIME_CHIME_URL, durationSec: TIME_CHECK_SEC } };
      day = withVersion(withPauseSound({ ...built, dayIndex, audio }));
    }
  } catch (error) {
    console.error("[station] the backup day failed:", error instanceof Error ? error.message : error);
  }
  backupDays.set(dayIndex, day);
  return day;
}

// Vercel's data cache outlives deployments, so the key includes the deployment: every deploy rebuilds the day
// with its own rules and never serves a day an older version built. (Locally the id is absent: "local".)
const cachedSchedule = unstable_cache(buildSchedule, ["day-schedule-v10-turso", serverEnv.deploymentId()], {
  tags: [SCHEDULE_TAG],
  revalidate: 6 * 3600,
});

/** The day listeners were already hearing (§26), else the backup library's own day (§25). */
const withoutDatabase = async (dayIndex: number) => (await lastCopy<DaySchedule>(`day-${dayIndex}`)) ?? backupSchedule(dayIndex);

const keptDays = new Map<number, string>();
/** After the answer is sent: this day and all its transcripts are kept as files, so nothing depends on the database later. */
function keepForLater(day: DaySchedule): void {
  if (keptDays.get(day.dayIndex) === day.version) return;
  try {
    after(async () => {
      if (keptDays.get(day.dayIndex) === day.version) return;
      const stored = await keepCopy(`day-${day.dayIndex}`, day.version, day);
      for (const id of Object.keys(day.transcripts)) await getTranscript(id);
      if (stored) keptDays.set(day.dayIndex, day.version);
    });
  } catch {
    // Outside a request (tests, scripts).
  }
}

/** Cached day; the last good copy or the backup day (§25) while the database is unreachable; null when nothing is programmed yet. */
export async function getDaySchedule(dayIndex: number): Promise<DaySchedule | null> {
  if (databaseDown()) return withoutDatabase(dayIndex);
  try {
    const day = await cachedSchedule(dayIndex);
    keepForLater(day);
    return day;
  } catch (error) {
    if (error instanceof NotProgrammedError) return null;
    console.error("[station] could not build the day schedule:", error instanceof Error ? error.message : error);
    dbDownUntil = Date.now() + DB_RETRY_MS;
    return withoutDatabase(dayIndex);
  }
}

export async function getPlayerSchedule(dayIndex: number): Promise<PlayerSchedule | null> {
  const [today, tomorrow] = await Promise.all([getDaySchedule(dayIndex), getDaySchedule(dayIndex + 1)]);
  if (!today) return null;
  return { ...today, nextDayFirst: tomorrow?.segments[0] ?? null };
}
