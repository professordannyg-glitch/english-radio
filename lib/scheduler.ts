// Station scheduler: the ONLY place with scheduling and date math.
// Pure functions: no DB, no network, no Date.now(). The current time is always passed in.

import { quoteTitle } from "./quotes.ts";
import { songOfTitle, specialOfTitle, storyOfTitle, type Special } from "./specials.ts";

export const DAY_SEC = 86_400;
export const DAY_MS = DAY_SEC * 1000;
const EPS = 1e-6;

/** lesson = teaching audio; station_id = jingle/sting; phrase = Phrase of the Hour; promo = legacy (old "ad" rows, never auto-programmed);
 * quote = Quote of the Hour, for its own level only (§24); music_bed = songs (none air since quotes replaced them, 24 Dec 2026); bed = the silent station bed; time = the live time announcement (§20), spoken
 * by the player when it airs, so it has no audio in the Library. */
export type SegmentKind = "lesson" | "station_id" | "phrase" | "promo" | "music_bed" | "bed" | "time" | "quote";

/** Live time announcement (§20): its length (chime + sentence), the stand-in asset id, and how often it airs. */
export const TIME_CHECK_SEC = 15;
export const TIME_CHECK_ID = "time-check";
export const TIME_CHECK_TITLE = "Live time check";
export const HALF_HOUR_SEC = 1800;

/** Why a segment differs from the plan. Shown in the studio timeline; listeners never see it. */
/** Beds (silent or royalty-free music) loop their file to fill any slot length. */
export function isLoopingKind(kind: SegmentKind): boolean {
  return kind === "bed" || kind === "music_bed";
}

/** "level" = the audio's level does not match the hour, so the station bed airs instead (never the wrong level).
 * "day" = a lesson booked for other weekdays, so the station bed airs instead. */
/** "week" = audio of another week (or of no week), so the station bed airs instead. */
export type HealReason = "missing" | "gap" | "shifted" | "trimmed" | "level" | "day" | "week";

export interface AssetInfo {
  id: string;
  kind: SegmentKind;
  title: string;
  artist: string | null;
  durationSec: number;
  /** Rotation weight 0–2. 0 = never auto-programmed. */
  weight: number;
  /** Learning level (lessons only). A lesson airs ONLY in hours of exactly this level; untagged = never aired. Ignored for other kinds. */
  level: Level | null;
  /** Weekdays it may air (bitmask, Monday = bit 0 … Sunday = bit 6). Omitted or ALL_DAYS = every day. */
  days?: number;
  /** The week (1–4) it belongs to (CLAUDE.md §19). Null or omitted = no week: never airs on a station day. Ignored for the station bed. */
  week?: number | null;
}

/** A planned item in a template or override (positions in seconds from station midnight). */
export interface PlannedSlot {
  id: string;
  kind: SegmentKind;
  assetId: string | null;
  startSec: number;
  durationSec: number;
}

/** A resolved, airable item. A day is a contiguous list covering exactly [0, DAY_SEC). */
export interface Segment {
  id: string;
  kind: SegmentKind;
  assetId: string;
  title: string;
  artist: string | null;
  startSec: number;
  endSec: number;
  durationSec: number;
  /** Beds loop their asset to fill the segment. */
  loop: boolean;
  healed: HealReason | null;
  /** The lesson's level; null for station IDs, phrases and beds. Always equals levelAt(startSec) when set. */
  level: Level | null;
}

// ---------------------------------------------------------------------------
// 0. Learning levels: one level per hour, cycling every 4 hours (24 % 4 === 0, so days line up)
// ---------------------------------------------------------------------------

export const LEVELS = ["beginner", "elementary", "intermediate", "advanced"] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_LABELS: Record<Level, string> = {
  beginner: "Beginner",
  elementary: "Elementary",
  intermediate: "Intermediate",
  advanced: "Advanced",
};
/** CEFR bands each level covers (Common European Framework of Reference). */
export const LEVEL_CEFR: Record<Level, readonly string[]> = {
  beginner: ["A1"],
  elementary: ["A2"],
  intermediate: ["B1", "B2"],
  advanced: ["C1", "C2"],
};
/** "A1", "B1–B2": the CEFR label shown next to a level. */
export function cefrLabel(level: Level): string {
  return LEVEL_CEFR[level].join("–");
}

export function levelAt(secondsOfDay: number): Level {
  const hour = Math.floor(Math.min(Math.max(secondsOfDay, 0), DAY_SEC - 1) / 3600);
  return LEVELS[hour % LEVELS.length]!;
}

// ---------------------------------------------------------------------------
// 0b. STRICT LEVEL MATCHING (permanent invariant, CLAUDE.md §13)
// A lesson airs ONLY inside one hour whose level equals the lesson's level.
// No fallback to another level or to untagged audio, ever. A quote follows the same rule (§24). Station IDs, Phrases
// of the Hour, songs and the station bed carry no level: they air in every hour at their fixed places
// (station ID at :00, Phrase of the Hour right after, a sting or bed closing the hour).
// ---------------------------------------------------------------------------

/** Kinds whose level must match the hour they air in. */
export const LEVEL_MATCHED_KINDS: readonly SegmentKind[] = ["lesson", "quote"];

export function isLevelMatchedKind(kind: SegmentKind): boolean {
  return LEVEL_MATCHED_KINDS.includes(kind);
}

/** True when an asset may air from startSec for durationSec: level-free kinds always; lessons
 * and quotes only when tagged with exactly the hour's level and lying fully inside that one hour. */
export function levelFits(asset: { kind: SegmentKind; level: Level | null }, startSec: number, durationSec: number): boolean {
  if (!isLevelMatchedKind(asset.kind)) return true;
  if (asset.level === null) return false;
  const endSec = startSec + Math.max(0, durationSec);
  const hour = Math.floor(Math.max(0, startSec + EPS) / 3600);
  const lastHour = Math.floor(Math.max(0, endSec - EPS) / 3600);
  return hour === lastHour && levelAt(startSec + EPS) === asset.level;
}

/** Seconds of day when the next hour (and therefore the next level) starts; DAY_SEC at the last hour. */
export function nextLevelStartSec(secondsOfDay: number): number {
  return Math.min(DAY_SEC, (Math.floor(secondsOfDay / 3600) + 1) * 3600);
}

// ---------------------------------------------------------------------------
// 0c. WEEKDAYS PER LEVEL (permanent invariant, CLAUDE.md §16)
// A lesson can be booked for some weekdays only. Each level+weekday has its own shuffle bag; a level with
// no lesson for that weekday falls back to its "Every day" lessons, then to the hour-clock fillers. Never
// another level, never another weekday.
// ---------------------------------------------------------------------------

/** Monday first. Index = bit position in a days mask. */
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const WEEKDAY_LABELS: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};
export const WEEKDAY_SHORT: Record<Weekday, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
export const ALL_DAYS = 0b1111111;

export function dayBit(day: Weekday): number {
  return 1 << WEEKDAYS.indexOf(day);
}

/** Normalises a stored mask: missing = all seven days (lessons from before weekdays existed). 0 = NO day: the lesson
 * was removed from its last day in the Studio and never airs until a day is picked again. */
export function normalizeDays(days: number | null | undefined): number {
  return (days ?? ALL_DAYS) & ALL_DAYS;
}

export function isEveryDay(days: number | null | undefined): boolean {
  return normalizeDays(days) === ALL_DAYS;
}

/** The weekdays in a mask, Monday first. */
export function daysList(days: number | null | undefined): Weekday[] {
  const d = normalizeDays(days);
  return WEEKDAYS.filter((w) => (d & dayBit(w)) !== 0);
}

export function daysFromList(list: readonly Weekday[]): number {
  return list.reduce((m, w) => m | dayBit(w), 0);
}

/** "All 7 days", "Mon", "Mon, Wed, Fri", "No day". */
export function daysLabel(days: number | null | undefined): string {
  if (normalizeDays(days) === 0) return "No day";
  return isEveryDay(days) ? "All 7 days" : daysList(days).map((w) => WEEKDAY_SHORT[w]).join(", ");
}

/** The weekday of a station day (taken at midday, so any station time zone within ±12 h is right). */
export function weekdayOf(dayIndex: number, epochUTCms: number): Weekday {
  const sunday0 = new Date(epochUTCms + dayIndex * DAY_MS + DAY_MS / 2).getUTCDay();
  return WEEKDAYS[(sunday0 + 6) % 7]!;
}

/** True when the asset may air on this weekday: the station bed always; everything else only on its booked days
 * (station IDs, phrases and music beds have days too since the 4-week system, §19; all seven = every day). */
export function dayFits(asset: { kind: SegmentKind; days?: number }, weekday: Weekday | undefined): boolean {
  if (asset.kind === "bed") return true;
  if (weekday === undefined) return normalizeDays(asset.days) !== 0; // no day = never airs
  return (normalizeDays(asset.days) & dayBit(weekday)) !== 0;
}

/** A level's pool on a weekday (CLAUDE.md §17): every lesson booked for that day, those ticked on all 7 days
 * included (`everyDay` is that subset, for display). Untagged and weight-0 lessons never air, so they are left
 * out. An empty pool = the level's hours that day play only station IDs, phrases and beds. */
export function lessonsForDay<T extends { kind: SegmentKind; level: Level | null; days?: number; weight: number }>(
  lessons: readonly T[],
  level: Level,
  weekday: Weekday,
): { pool: T[]; everyDay: T[] } {
  const pool = lessons.filter((l) => l.kind === "lesson" && l.level === level && l.weight > 0 && dayFits(l, weekday));
  return { pool, everyDay: pool.filter((l) => isEveryDay(l.days)) };
}

// ---------------------------------------------------------------------------
// 0d. FOUR WEEKS (permanent invariant, CLAUDE.md §19)
// Every lesson, station ID, phrase and music bed belongs to one week. Only the active week airs. Which week is
// active, and when it advances, is decided in lib/weeks.ts.
// ---------------------------------------------------------------------------

export const WEEKS = [1, 2, 3, 4] as const;
export type Week = (typeof WEEKS)[number];

/** Which week is active from which second of a station day (one entry, or more after a manual change that day). */
export type DayWeeks = readonly { fromSec: number; week: Week }[];

export function weekAtSec(weeks: DayWeeks, sec: number): Week {
  let active: Week = weeks[0]?.week ?? 1;
  for (const w of weeks) if (w.fromSec <= sec + EPS) active = w.week;
  return active;
}

/** True when the asset may air while `week` is active: the station bed always, everything else only in its own week. */
export function weekFits(asset: { kind: SegmentKind; week?: number | null }, week: Week | undefined): boolean {
  if (week === undefined || asset.kind === "bed") return true;
  return asset.week === week;
}

/** Each level airs 3 one-hour blocks in every 12-hour half (hour % 4). */
export const LEVEL_HOURS_PER_HALF = 3;
/** The owner's target: 15 lessons per level per weekday (about 5 per level hour). */
export const LESSONS_PER_LEVEL_DAY = 15;
/** Owner rule, 22 Dec 2026 (§19): a complete day and level has at least 180 minutes of different lessons. */
export const LEVEL_DAY_MIN_SEC = 180 * 60;

/** Whether a level+weekday pool fills its 3 hours of a 12-hour half without repeating (CLAUDE.md §17).
 * `lessonRoomSec` = lesson time in one level hour (`lessonCapacitySec`). Short pool = lessons repeat before
 * the half ends (only after all of them aired), and the Studio shows it in red. */
export function halfDayFit(durationsSec: readonly number[], lessonRoomSec: number): { haveSec: number; needSec: number; short: boolean } {
  const haveSec = durationsSec.reduce((s, d) => s + d, 0);
  const needSec = LEVEL_HOURS_PER_HALF * Math.max(0, lessonRoomSec);
  return { haveSec, needSec, short: haveSec + EPS < needSec };
}

// ---------------------------------------------------------------------------
// 1. Day clock
// ---------------------------------------------------------------------------

export interface DayClock {
  dayIndex: number;
  /** 0 <= secondsOfDay < DAY_SEC */
  secondsOfDay: number;
}

export function dayClock(nowUTCms: number, epochUTCms: number): DayClock {
  const elapsedMs = nowUTCms - epochUTCms;
  const dayIndex = Math.floor(elapsedMs / DAY_MS);
  return { dayIndex, secondsOfDay: (elapsedMs - dayIndex * DAY_MS) / 1000 };
}

export function dayStartUTCms(dayIndex: number, epochUTCms: number): number {
  return epochUTCms + dayIndex * DAY_MS;
}

/** Binary search: index of the segment with startSec <= sec < endSec, or -1. */
export function findSegmentIndex(day: readonly Segment[], secondsOfDay: number): number {
  let lo = 0;
  let hi = day.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const seg = day[mid]!;
    if (secondsOfDay < seg.startSec) hi = mid - 1;
    else if (secondsOfDay >= seg.endSec) lo = mid + 1;
    else return mid;
  }
  return -1;
}

export interface StationState {
  dayIndex: number;
  secondsOfDay: number;
  current: Segment;
  /** Seconds into the current segment. */
  seekOffsetSec: number;
  /** Seconds into the audio file (differs from seekOffsetSec for looping beds). */
  audioOffsetSec: number;
  remainingSec: number;
  /** Following segment; at the end of the day, the next day's first segment. */
  next: Segment | null;
}

export function stationState(
  clock: DayClock,
  day: readonly Segment[],
  nextDayFirst: Segment | null,
  assetDurations: ReadonlyMap<string, number>,
): StationState {
  const i = findSegmentIndex(day, clock.secondsOfDay);
  if (i < 0) throw new Error("Day does not cover secondsOfDay: run buildDay() first");
  const current = day[i]!;
  const seekOffsetSec = clock.secondsOfDay - current.startSec;
  return {
    dayIndex: clock.dayIndex,
    secondsOfDay: clock.secondsOfDay,
    current,
    seekOffsetSec,
    audioOffsetSec: audioOffsetSec(current, seekOffsetSec, assetDurations.get(current.assetId) ?? current.durationSec),
    remainingSec: current.endSec - clock.secondsOfDay,
    next: day[i + 1] ?? nextDayFirst,
  };
}

/** Where to seek the audio element: looping beds wrap around their file length. */
export function audioOffsetSec(seg: Segment, seekOffsetSec: number, assetDurationSec: number): number {
  if (seg.loop && assetDurationSec > 0) return seekOffsetSec % assetDurationSec;
  return seekOffsetSec;
}

// ---------------------------------------------------------------------------
// 2. Building and healing a day
// ---------------------------------------------------------------------------

/** A today-only override replaces the whole template for that day. */
export function resolveDaySlots(
  templateSlots: readonly PlannedSlot[],
  overrideSlots: readonly PlannedSlot[] | null,
): readonly PlannedSlot[] {
  return overrideSlots ?? templateSlots;
}

/**
 * Turns planned slots into an airable day with no gaps.
 * - Missing asset: the slot plays the station bed for its planned duration.
 * - Real asset: plays its real (probed) duration, so drift is absorbed here.
 * - Starts stay anchored: a hole before a slot is filled with bed; an item that
 *   runs long pushes the following items later ("shifted").
 * - Anything past midnight is trimmed or dropped; the end of the day is padded with bed.
 */
export function buildDay(
  slots: readonly PlannedSlot[],
  assets: ReadonlyMap<string, AssetInfo>,
  bed: AssetInfo,
  /** The station day's weekday: audio booked for other weekdays airs the bed (healed "day"). */
  weekday?: Weekday,
  /** The active week through the day: audio of another week airs the bed (healed "week", §19). */
  weeks?: DayWeeks,
  /** The day's special (§22), null on a normal day: a special's audio airs only on its own date, whatever week or weekday it was filed under. */
  special: Special | null = null,
): Segment[] {
  const sorted = [...slots].sort((a, b) => a.startSec - b.startSec);
  const day: Segment[] = [];
  let cursor = 0;

  // Times are rounded to the millisecond so sums of float lengths never land a hair before an hour
  // boundary (e.g. 57599.99999999999 instead of 16:00), which would blur which level's hour a segment is in.
  const ms = (sec: number) => Math.round(sec * 1000) / 1000;
  const push = (seg: Omit<Segment, "endSec" | "durationSec">, durationSec: number) => {
    const end = Math.min(DAY_SEC, ms(seg.startSec + durationSec));
    if (end - seg.startSec <= EPS) return;
    const trimmed = end < seg.startSec + durationSec - EPS;
    day.push({
      ...seg,
      endSec: end,
      durationSec: end - seg.startSec,
      healed: trimmed ? "trimmed" : seg.healed,
    });
    cursor = end;
  };
  const bedSegment = (id: string, startSec: number, healed: HealReason | null) => ({
    id,
    kind: "bed" as const,
    assetId: bed.id,
    title: bed.title,
    artist: null,
    startSec,
    loop: true,
    healed,
    level: null,
  });

  for (const slot of sorted) {
    if (cursor >= DAY_SEC - EPS) break;
    const plannedStart = ms(Math.max(0, slot.startSec));
    if (plannedStart > cursor + EPS) push(bedSegment(`gap-${cursor}`, cursor, "gap"), plannedStart - cursor);
    const start = cursor;
    const shifted = start > plannedStart + EPS;
    const asset = slot.assetId ? assets.get(slot.assetId) : undefined;
    const own = asset ? specialOfTitle(asset.title) : null;

    if (slot.kind === "time") {
      // Spoken by the player from this segment's real start, so even a shifted one says the right time.
      push(
        { id: slot.id, kind: "time", assetId: TIME_CHECK_ID, title: TIME_CHECK_TITLE, artist: null, startSec: start, loop: false, healed: shifted ? "shifted" : null, level: null },
        TIME_CHECK_SEC,
      );
    } else if (!asset) {
      push(bedSegment(slot.id, start, "missing"), slot.durationSec);
    } else if (!levelFits(asset, start, isLoopingKind(slot.kind) ? slot.durationSec : asset.durationSec)) {
      // Wrong level for this hour (or spills into the next hour): the station bed airs, never the wrong level.
      push(bedSegment(slot.id, start, "level"), isLoopingKind(slot.kind) ? slot.durationSec : asset.durationSec);
    } else if (own ? own.id !== special?.id : !dayFits(asset, weekday)) {
      // Booked for other weekdays: the station bed airs, never a lesson on a day it isn't booked for.
      push(bedSegment(slot.id, start, "day"), isLoopingKind(slot.kind) ? slot.durationSec : asset.durationSec);
    } else if (!own && weeks && !weekFits(asset, weekAtSec(weeks, start))) {
      // Another week's audio (or audio with no week): the station bed airs, never the wrong week.
      push(bedSegment(slot.id, start, "week"), isLoopingKind(slot.kind) ? slot.durationSec : asset.durationSec);
    } else if (isLoopingKind(slot.kind)) {
      push(
        { id: slot.id, kind: slot.kind, assetId: asset.id, title: asset.title, artist: null, startSec: start, loop: !songOfTitle(asset.title), healed: shifted ? "shifted" : null, level: null },
        slot.durationSec,
      );
    } else {
      push(
        {
          id: slot.id,
          kind: slot.kind,
          assetId: asset.id,
          title: asset.title,
          artist: asset.artist,
          startSec: start,
          loop: false,
          healed: shifted ? "shifted" : null,
          level: isLevelMatchedKind(asset.kind) ? asset.level : null,
        },
        asset.durationSec,
      );
    }
  }
  if (cursor < DAY_SEC - EPS) push(bedSegment(`gap-${cursor}`, cursor, "gap"), DAY_SEC - cursor);
  assertContiguous(day);
  return day;
}

/** The healing invariant: starts at 0, no gaps or overlaps, ends at DAY_SEC. */
export function assertContiguous(day: readonly Segment[]): void {
  if (day.length === 0) throw new Error("Day is empty");
  if (Math.abs(day[0]!.startSec) > EPS) throw new Error("Day must start at 0");
  for (let i = 1; i < day.length; i++) {
    if (Math.abs(day[i]!.startSec - day[i - 1]!.endSec) > EPS) {
      throw new Error(`Discontinuity at ${day[i - 1]!.endSec}s`);
    }
  }
  if (Math.abs(day[day.length - 1]!.endSec - DAY_SEC) > EPS) throw new Error("Day must end at 86400s");
}

// ---------------------------------------------------------------------------
// 3. Seek rules
// ---------------------------------------------------------------------------

/** Forward seeking is never allowed unless ALLOW_SEEK_FORWARD is true. */
export function canSeek(targetSecOfDay: number, nowSecOfDay: number, allowSeekForward = false): boolean {
  if (targetSecOfDay < 0) return false;
  return allowSeekForward || targetSecOfDay <= nowSecOfDay;
}

export type PlaybackTarget =
  | { mode: "live" }
  | { mode: "catchup"; segment: Segment; offsetSec: number; secondsOfDay: number };

/** Catch-up into today's aired items. Reaching or passing live snaps back to live. */
export function resolvePlayback(
  day: readonly Segment[],
  targetSecOfDay: number,
  nowSecOfDay: number,
): PlaybackTarget {
  if (targetSecOfDay < 0 || targetSecOfDay >= nowSecOfDay - EPS) return { mode: "live" };
  const i = findSegmentIndex(day, targetSecOfDay);
  if (i < 0) return { mode: "live" };
  const segment = day[i]!;
  return { mode: "catchup", segment, offsetSec: targetSecOfDay - segment.startSec, secondsOfDay: targetSecOfDay };
}

// ---------------------------------------------------------------------------
// 4. Auto-programming: SHUFFLE-BAG ROTATION (permanent invariant, CLAUDE.md §14)
// Every pool (each level's lessons, station IDs, phrases, music beds) plays every item once
// before any repeats. A cycle's order is a seeded shuffle of (pool, cycle number), so every
// listener hears the same thing and each cycle sounds different. Cycles carry across midnight
// (the rotation state at the end of a day starts the next); new items join the current cycle's
// unplayed set; deleted items simply drop out.
// ---------------------------------------------------------------------------

/** FNV-1a: a stable 32-bit hash for seeds. */
function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Deterministic PRNG (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Where one pool stands: which cycle it is in and what already played in that cycle. */
export interface BagState {
  cycle: number;
  played: string[];
}
/** Keys: "lesson:beginner" … "lesson:advanced", "station_id", "phrase", "music_bed". Stored as JSON. */
export type RotationState = Record<string, BagState>;

export const STATION_SEED = "professor-denny-english-radio";

/** The play order of one cycle: a seeded shuffle of the pool, the same for everyone. */
export function cycleOrder(key: string, cycle: number, ids: readonly string[]): string[] {
  const order = [...ids].sort();
  const rand = seededRandom(hash32(`${STATION_SEED}|${key}|${cycle}`));
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

/** Music instead of a lesson is accepted up to this long, to keep a lesson from coming back too soon. */
const FILL_LOSS_SEC = 300;
/** A new round should not open with lessons heard less than this long ago: first 11 hours (three of the level's hours), then 7 (two). */
const REPEAT_GAPS_SEC = [11 * 3600, 7 * 3600] as const;

/** A shuffle bag over one pool. Nothing repeats until the whole pool has played; then a new shuffled cycle. */
export class ShuffleBag {
  private cycle: number;
  private played: Set<string>;
  private readonly byId: Map<string, AssetInfo>;
  private readonly key: string;

  constructor(key: string, items: readonly AssetInfo[], state?: BagState) {
    this.key = key;
    this.byId = new Map(items.map((a) => [a.id, a]));
    this.cycle = state?.cycle ?? 0;
    // Deleted items drop out; new items are simply not in `played`, so they join this cycle's unplayed set.
    this.played = new Set((state?.played ?? []).filter((id) => this.byId.has(id)));
  }

  get size(): number {
    return this.byId.size;
  }

  /** Every item of the current cycle has aired. */
  get done(): boolean {
    return this.byId.size > 0 && this.played.size >= this.byId.size;
  }

  /** The cycle in progress (0 = the first). */
  get cycleNumber(): number {
    return this.cycle;
  }

  /** Starts a new shuffled cycle now (the 12:00 repeat, CLAUDE.md §17). Call only once every item has aired. */
  newCycle(): void {
    this.cycle += 1;
    this.played = new Set();
  }

  private rollIfDone(): void {
    if (this.byId.size > 0 && this.played.size >= this.byId.size) {
      this.cycle += 1;
      this.played = new Set();
    }
  }

  /** Unplayed items of the current cycle in their seeded order. */
  unplayed(): AssetInfo[] {
    this.rollIfDone();
    return cycleOrder(this.key, this.cycle, [...this.byId.keys()])
      .filter((id) => !this.played.has(id))
      .map((id) => this.byId.get(id)!);
  }

  /** Next unplayed item that is at most maxSec long and is not `avoid` (the item airing just before), or null.
   * Never starts a new cycle early: if unplayed items exist but none fits, it returns null. */
  next(maxSec = Infinity, avoid: string | null = null): AssetInfo | null {
    const pick = this.unplayed().find((a) => a.durationSec <= maxSec + EPS && a.id !== avoid);
    if (!pick) return null;
    this.mark(pick.id);
    return pick;
  }

  /** Unplayed items that together fill maxSec best (in cycle order), so a lesson ends as close as possible to :30 or the hour.
   * Never starts a new cycle early: an empty list means nothing unplayed fits. `avoid` = sets of ids to leave out, the
   * strictest first: a looser set is used only when the stricter one would leave FILL_LOSS_SEC more of the time empty. */
  takeBest(maxSec: number, avoid: readonly ReadonlySet<string>[] = []): AssetInfo[] {
    const best = this.bestOf(maxSec, avoid);
    for (const item of best) this.mark(item.id);
    return best;
  }

  /** What `takeBest` would take, without taking it. `eachSec` = time kept free next to every item (its filler, §28). */
  bestOf(maxSec: number, avoid: readonly ReadonlySet<string>[] = [], eachSec = 0): AssetInfo[] {
    const length = (list: readonly AssetInfo[]) => list.reduce((n, a) => n + a.durationSec + eachSec, 0);
    let best: AssetInfo[] = [];
    for (const [i, leaveOut] of (avoid.length ? avoid : [new Set<string>()]).entries()) {
      const fit = this.bestFit(maxSec, leaveOut, eachSec);
      if (i === 0 || (fit.length > 0 && best.length === 0) || (i < avoid.length - 1 && length(fit) > length(best) + FILL_LOSS_SEC)) best = fit;
      if (best.length > 0 && maxSec - length(best) <= FILL_LOSS_SEC) break; // nothing looser could fill it much better
    }
    return best;
  }

  private bestFit(maxSec: number, leaveOut: ReadonlySet<string>, eachSec: number): AssetInfo[] {
    const room = Math.floor(maxSec + EPS);
    const sums = new Map<number, AssetInfo[]>([[0, []]]);
    for (const item of this.unplayed()) {
      if (leaveOut.has(item.id)) continue;
      for (const [sum, list] of [...sums]) {
        const total = sum + Math.ceil(item.durationSec + eachSec - EPS);
        if (total <= room && !sums.has(total)) sums.set(total, [...list, item]);
      }
    }
    return sums.get(Math.max(...sums.keys())) ?? [];
  }

  /** Records an item that aired (used to replay kept slots when re-planning a day). */
  mark(id: string): void {
    if (!this.byId.has(id)) return;
    this.rollIfDone();
    this.played.add(id);
  }

  /** Puts the items that aired the fewest times today next. Only needed when the pool changed during the day: a lesson
   * uploaded in the afternoon plays before any other lesson airs again (§17). */
  catchUp(playsToday: ReadonlyMap<string, number>): void {
    const plays = (id: string) => playsToday.get(id) ?? 0;
    const ids = [...this.byId.keys()];
    const fewest = Math.min(...ids.map(plays));
    const ahead = ids.filter((id) => plays(id) > fewest);
    if (ahead.length > 0 && (ahead.length !== this.played.size || ahead.some((id) => !this.played.has(id)))) this.played = new Set(ahead);
  }

  state(): BagState {
    return { cycle: this.cycle, played: [...this.played].sort() };
  }
}

export interface HalfHour {
  startSec: number;
  level: Level;
  /** Time for lessons in this half hour. */
  roomSec: number;
  /** Default half an hour; a full hour on days planned by the hour (`Special.byHour`). */
  lengthSec?: number;
  /** Time kept free next to every lesson for its filler (§28). */
  eachSec?: number;
}

/** Orders tried when planning a special day; the best one wins. */
const ROTATION_TRIES = 1500;
/** The same carol at another level should come back only after this long. */
const STORY_GAP_SEC = 3 * 3600;

/**
 * STRICT ROTATION for special days (CLAUDE.md §22), all four levels planned together. Each level has one queue: the next
 * lesson is always one that aired the fewest times today, and among lessons already heard the one that aired longest ago.
 * So nothing repeats before every lesson of the level has aired, and what already aired today (`aired`) counts, whenever the
 * plan is made. Only the order of lessons not yet aired is free. The same carols exist at all four levels, so that freedom is
 * used to keep a carol just heard at one level away from the next ones, and to fill the half hours. Seeded: the same for
 * every listener.
 */
export function planStrictRotation(
  key: string,
  pools: ReadonlyMap<Level, readonly AssetInfo[]>,
  aired: readonly { assetId: string; startSec: number }[],
  halves: readonly HalfHour[],
): Map<number, AssetInfo[]> {
  interface Entry { item: AssetInfo; story: string; plays: number; last: number }
  const start = new Map<Level, Entry[]>();
  const stories = new Map<string, number>();
  for (const [level, pool] of pools) {
    const widest = Math.max(0, ...halves.filter((h) => h.level === level).map((h) => h.roomSec));
    start.set(level, pool.map((item) => {
      const times = aired.filter((x) => x.assetId === item.id).map((x) => x.startSec);
      const e = { item, story: storyOfTitle(item.title), plays: times.length, last: Math.max(-Infinity, ...times) };
      stories.set(e.story, Math.max(stories.get(e.story) ?? -Infinity, e.last));
      return e;
    }).filter((e) => e.item.durationSec <= widest + EPS)); // its filler may give way, the lesson never
  }
  const inOrder = [...halves].sort((a, b) => a.startSec - b.startSec);

  let plan = new Map<number, AssetInfo[]>();
  let best = -Infinity;
  for (let t = 0; t < ROTATION_TRIES; t++) {
    const queues = new Map<Level, Entry[]>();
    const seed = new Map<string, number>();
    for (const [level, entries] of start) {
      queues.set(level, entries.map((e) => ({ ...e })));
      cycleOrder(`${key}:${level}`, t, entries.map((e) => e.item.id)).forEach((id, i) => seed.set(id, i / entries.length));
    }
    const heard = new Map(stories);
    const mix = (t % 4) * HALF_HOUR_SEC;
    const tried = new Map<number, AssetInfo[]>();
    let score = 0;
    for (const half of inOrder) {
      const queue = queues.get(half.level) ?? [];
      const list: AssetInfo[] = [];
      const end = half.startSec + (half.lengthSec ?? HALF_HOUR_SEC);
      let at = end - half.roomSec;
      const each = half.eachSec ?? 0;
      while (queue.length > 0) {
        const fewest = Math.min(...queue.map((e) => e.plays));
        const next = queue.filter((e) => e.plays === fewest);
        const unheard = next.filter((e) => e.last === -Infinity);
        const rank = (e: Entry) => Math.max(heard.get(e.story) ?? 0, -DAY_SEC) + seed.get(e.item.id)! * (mix + 1);
        // Not aired yet: any of them may come next, best the carol heard longest ago. Else strictly the lesson heard longest ago.
        const pick = unheard.length > 0
          ? unheard.reduce<Entry | null>((a, b) => (at + b.item.durationSec + each > end + EPS || (a && rank(a) <= rank(b)) ? a : b), null)
          : next.reduce((a, b) => (b.last < a.last ? b : a));
        if (!pick || at + pick.item.durationSec + each > end + EPS) break;
        const gap = at - (heard.get(pick.story) ?? -Infinity);
        score += pick.item.durationSec - Math.max(0, 1 - gap / STORY_GAP_SEC) * 1800 - (gap < STORY_GAP_SEC / 2 ? 6000 : 0);
        heard.set(pick.story, at);
        pick.plays += 1;
        pick.last = at;
        list.push(pick.item);
        at += pick.item.durationSec + each;
      }
      tried.set(half.startSec, list);
    }
    if (score > best + EPS) {
      best = score;
      plan = tried;
    }
  }
  return plan;
}

// ---- Fillers: one at a time, never the same clock hour two days running (CLAUDE.md §28) ----

/** Station ID, Phrase of the Hour and Quote of the Hour: what plays between lessons. */
export const FILLER_KINDS = ["station_id", "phrase", "quote"] as const satisfies readonly SegmentKind[];
export function isFillerKind(kind: SegmentKind): boolean {
  return (FILLER_KINDS as readonly SegmentKind[]).includes(kind);
}

/** What listeners recognise a filler by. Weeks 1 and 2 hold copies of the same 32 quotes: a copy is the same quote. */
export function fillerKey(a: { kind: SegmentKind; title: string }): string {
  return `${a.kind}:${(a.kind === "quote" ? quoteTitle(a.title) : a.title).toLowerCase().replace(/\.(mp3|m4a|wav|ogg|aac)$/, "").replace(/[^a-z0-9]+/g, "")}`;
}

/** Leftover time longer than this is shared out as short pauses instead of one long silence. */
const PAUSE_SPLIT_SEC = 12;
/** The same filler should come back only after this long, the longest that works. */
const FILLER_APART_SEC = [12 * 3600, 9 * 3600, 7 * 3600, 5 * 3600, 3 * 3600, 2 * 3600, 3600, 0] as const;
/** Kept inside the stored rotation: every filler that aired on a day ("startSec|key"); `cycle` = that day. */
export const FILLER_MEMORY_KEY = "_fillers";

interface FillerAiring { key: string; startSec: number }

export function fillerMemory(slots: readonly PlannedSlot[], dayIndex: number, assets: readonly AssetInfo[]): BagState {
  const byId = new Map(assets.map((a) => [a.id, a]));
  return {
    cycle: dayIndex,
    played: slots.flatMap((s) => {
      const a = s.assetId ? byId.get(s.assetId) : undefined;
      return a && isFillerKind(s.kind) ? [`${Math.round(s.startSec)}|${fillerKey(a)}`] : [];
    }),
  };
}

/** What aired the day before `dayIndex`; empty when that day isn't known. */
function readFillerMemory(rotation: RotationState, dayIndex: number): FillerAiring[] {
  const kept = rotation[FILLER_MEMORY_KEY];
  if (kept?.cycle !== dayIndex - 1) return [];
  return kept.played.map((x) => ({ startSec: Number(x.slice(0, x.indexOf("|"))), key: x.slice(x.indexOf("|") + 1) }));
}

/** Two moments of consecutive days are "the same clock time" in the same hour, or less than half an hour apart. */
const sameClock = (a: number, b: number) => Math.floor(a / 3600) === Math.floor(b / 3600) || Math.abs(a - b) < HALF_HOUR_SEC;

/**
 * Chooses one pool's fillers for the places `at` (seconds of the day, in order). Round by round: all of the pool airs before
 * any airs again today (what already aired `today` counts), and none at a clock time where it aired `yesterday`. Within that,
 * the same filler comes back as late as possible. A round is a matching of fillers and places, so it is found whenever it
 * exists. Seeded: the same for every listener.
 */
export function assignFillers(seed: string, items: readonly AssetInfo[], at: readonly number[], today: readonly FillerAiring[], yesterday: readonly FillerAiring[]): AssetInfo[] {
  const heard = [...today];
  const out: AssetInfo[] = [];
  const oneEach = new Map(items.map((a) => [fillerKey(a), a]));
  for (let round = 0; oneEach.size > 0 && out.length < at.length; round++) {
    const plays = (key: string) => heard.filter((h) => h.key === key).length;
    const fewest = Math.min(...[...oneEach.keys()].map(plays));
    const due = cycleOrder(seed, round, [...oneEach.keys()].filter((k) => plays(k) === fewest));
    // Those that aired least yesterday come first when the round can't finish today.
    const often = (key: string) => yesterday.filter((y) => y.key === key).length;
    due.sort((a, b) => often(a) - often(b));
    const places = at.slice(out.length, out.length + due.length);
    let found: string[] | null = null;
    // Only on a day that began under other rules can a round be impossible: then the clock time counts first, the round second.
    const all = [...oneEach.keys()].sort((a, b) => plays(a) - plays(b));
    for (const [strict, from] of [[true, due], [true, all], [false, due]] as const) {
      for (const apart of FILLER_APART_SEC) {
        const fits = (key: string, sec: number) =>
          !(strict && yesterday.some((y) => y.key === key && sameClock(y.startSec, sec))) &&
          !heard.some((h) => h.key === key && sec - h.startSec < apart) &&
          !yesterday.some((y) => y.key === key && sec + DAY_SEC - y.startSec < apart);
        found = matchPlaces(places, from, fits);
        if (found) break;
      }
      if (found) break;
    }
    for (const [i, key] of (found ?? due.slice(0, places.length)).entries()) {
      out.push(oneEach.get(key)!);
      heard.push({ key, startSec: places[i]! });
    }
  }
  return out;
}

/** One different key for every place, or null when impossible (augmenting paths; earlier keys are preferred). */
function matchPlaces(places: readonly number[], keys: readonly string[], fits: (key: string, sec: number) => boolean): string[] | null {
  const placeOf = new Map<string, number>();
  const tryPlace = (i: number, seen: Set<string>): boolean => {
    for (const key of keys) {
      if (seen.has(key) || !fits(key, places[i]!)) continue;
      seen.add(key);
      const taken = placeOf.get(key);
      if (taken === undefined || tryPlace(taken, seen)) {
        placeOf.set(key, i);
        return true;
      }
    }
    return false;
  };
  for (let i = 0; i < places.length; i++) if (!tryPlace(i, new Set())) return null;
  const out: string[] = [];
  for (const [key, i] of placeOf) out[i] = key;
  return out;
}

export interface FillerAudit {
  /** Fillers with no lesson since the filler before: must be 0. */
  inSequence: number;
  /** Fillers of the same kind as the filler before: must be 0. */
  sameKind: number;
  /** Fillers that aired again before all of their kind (quotes: of their level) had: must be 0. */
  early: number;
  /** Fillers that aired at the same clock time the day before: must be 0. */
  sameTime: number;
  fillers: number;
  songs: number;
  silentSec: number;
  longestPauseSec: number;
}

/** Checks a day's fillers by the rules of §28. `pool` = the fillers that could air that day; `before` = the day before. */
export function auditFillers(
  day: readonly Pick<Segment, "kind" | "title" | "startSec" | "durationSec">[],
  pool: readonly AssetInfo[],
  before: readonly Pick<Segment, "kind" | "title" | "startSec">[] = [],
): FillerAudit {
  const r: FillerAudit = { inSequence: 0, sameKind: 0, early: 0, sameTime: 0, fillers: 0, songs: 0, silentSec: 0, longestPauseSec: 0 };
  const plays = new Map(pool.filter((a) => isFillerKind(a.kind)).map((a) => [fillerKey(a), { group: `${a.kind}:${a.kind === "quote" ? a.level : ""}`, n: 0 }]));
  const last = before.filter((s) => isFillerKind(s.kind)).map((s) => ({ key: fillerKey(s), startSec: s.startSec }));
  let lesson = true;
  let kind: SegmentKind | null = null;
  for (const s of day) {
    if (s.kind === "lesson") lesson = true;
    if (s.kind === "music_bed") r.songs++;
    if (s.kind === "bed") {
      r.silentSec += s.durationSec;
      r.longestPauseSec = Math.max(r.longestPauseSec, s.durationSec);
    }
    if (!isFillerKind(s.kind)) continue;
    r.fillers++;
    if (!lesson) r.inSequence++;
    if (s.kind === kind) r.sameKind++;
    lesson = false;
    kind = s.kind;
    const key = fillerKey(s);
    if (last.some((y) => y.key === key && sameClock(y.startSec, s.startSec))) r.sameTime++;
    const me = plays.get(key);
    if (!me) continue;
    if ([...plays.values()].some((p) => p.group === me.group && p.n < me.n)) r.early++;
    me.n++;
  }
  return r;
}

export interface AutoProgramInput {
  dayIndex: number;
  /** Station epoch, to know each day's weekday (lesson days, §16). Default 0. */
  epochUTCms?: number;
  lessons: readonly AssetInfo[];
  stationIds: readonly AssetInfo[];
  phrases: readonly AssetInfo[];
  /** Royalty-free beds (optional): fill the end of an hour instead of silence. */
  musicBeds?: readonly AssetInfo[];
  /** Quotes of the Hour (§24): full items between the lessons, only in hours of their own level. A week that has them plays no songs. */
  quotes?: readonly AssetInfo[];
  bed: AssetInfo;
  /** Rotation at the start of this day (the end state of the day before). Empty = fresh cycles. */
  rotation?: RotationState;
  /** Re-planning: keep these slots (all before fromSec) and program from fromSec (an hour boundary). */
  keep?: readonly PlannedSlot[];
  fromSec?: number;
  /** The active week (§19): only its audio is used. Omitted = no week filter (hand-made templates, tests). */
  week?: Week;
  /** Live time announcement at every :00 and :30 (§20). On for every station day; off by default for the older rules' tests. */
  timeCheck?: boolean;
  /** A special day (§22): only the special's own audio is used, and no other day ever uses it. */
  special?: Special | null;
}

export interface AutoProgramResult {
  slots: PlannedSlot[];
  /** Rotation at the end of the day: pass it to the next day. */
  rotation: RotationState;
}

/** A level's pool for one station day (CLAUDE.md §17): fresh every day, seeded by day, level and weekday. */
const lessonDayKey = (level: Level, day: Weekday, dayIndex: number, week?: Week) =>
  `lesson:${level}:${day}:d${dayIndex}${week === undefined ? "" : `:w${week}`}`;
/** The second 12-hour half starts at noon. */
export const HALF_DAY_SEC = DAY_SEC / 2;

/** The longest lesson auto-program can place: an hour minus the longest station ID and phrase (and its two time announcements). */
export function lessonCapacitySec(stationIds: readonly AssetInfo[], phrases: readonly AssetInfo[], timeCheck = false): number {
  const longest = (xs: readonly AssetInfo[]) => xs.reduce((m, a) => Math.max(m, a.durationSec), 0);
  return 3600 - longest(stationIds) - longest(phrases) - (timeCheck ? 2 * TIME_CHECK_SEC : 0);
}

/**
 * Programs a day (or the rest of one) of learning blocks with shuffle-bag rotation. Each hour:
 * station ID at :00 → Phrase of the Hour → unplayed lessons of the hour's level (seeded cycle order,
 * first one that fits) → the end of the hour is filled with a station ID, then a music bed if one
 * exists, else alternating station IDs / phrases while any fits; only a remainder shorter than every
 * filler is silent. An hour whose level has no lessons: station ID, phrase, then a music bed or the
 * silent bed. Never another level's lesson. Same input → same output.
 */
export function autoProgramDayWithState(input: AutoProgramInput): AutoProgramResult {
  const { week, special = null } = input;
  const weekday = weekdayOf(input.dayIndex, input.epochUTCms ?? 0);
  /** On a special day: that special's audio, whatever week or day it was filed under. On every other day: never a special's audio. */
  const booked = (a: AssetInfo) =>
    special ? specialOfTitle(a.title)?.id === special.id : weekFits(a, week) && dayFits(a, weekday) && specialOfTitle(a.title) === null;
  const usable = (a: AssetInfo) => a.weight > 0 && a.durationSec > 0 && booked(a);
  const stationIdItems = input.stationIds.filter((a) => usable(a) && a.kind === "station_id");
  const phraseItems = input.phrases.filter((a) => usable(a) && a.kind === "phrase");
  const capacity = lessonCapacitySec(stationIdItems, phraseItems, input.timeCheck);
  const rotation = input.rotation ?? {};
  const bags = new Map<string, ShuffleBag>();
  const bag = (key: string, items: readonly AssetInfo[]) => {
    let b = bags.get(key);
    // Lesson pools always start fresh (per day, §17); only fillers continue from the rotation.
    if (!b) bags.set(key, (b = new ShuffleBag(key, items, key.startsWith("lesson:") ? undefined : rotation[key])));
    return b;
  };
  /** Fillers rotate per week; a week whose fillers differ by day rotates each weekday's own set (§19). A pool that
   * plays all seven days keeps one bag, so it still carries across midnight (§14). */
  const fillerBag = (type: SegmentKind, items: readonly AssetInfo[], level?: Level) => {
    const kind = level ? `${type}:${level}` : type;
    if (special) return bag(`${kind}:${special.id}`, items); // its own bag: the weeks' rotations stay untouched
    if (week === undefined) return bag(kind, items);
    const key = items.every((a) => isEveryDay(a.days)) ? `${kind}:w${week}` : `${kind}:w${week}:${weekday}`;
    // Week 1 continues the rotation from before weeks existed.
    if (!rotation[key] && week === 1 && rotation[kind]) bags.set(key, new ShuffleBag(key, items, { ...rotation[kind] }));
    return bag(key, items);
  };
  const ids = fillerBag("station_id", stationIdItems);
  const phrases = fillerBag("phrase", phraseItems);
  // A special with its own quotes at every level plays only those (New Year); else the active week's, like any other day
  // (Christmas; §22, §24). A special's quotes never air on another day.
  const realQuotes = (input.quotes ?? []).filter((q) => q.kind === "quote" && q.level !== null && q.weight > 0 && q.durationSec > 0);
  const ownQuotes = special ? realQuotes.filter((q) => specialOfTitle(q.title)?.id === special.id) : [];
  const quoteItems = LEVELS.every((l) => ownQuotes.some((q) => q.level === l))
    ? ownQuotes
    : realQuotes.filter((q) => specialOfTitle(q.title) === null && weekFits(q, week) && dayFits(q, weekday));
  /** Each level's quotes rotate on their own (and per week): all play once before any repeats, also over midnight. */
  const quotesOf = (level: Level) => fillerBag("quote", quoteItems.filter((q) => q.level === level), level);
  // No music on special days either (owner's rule, 24 Dec 2026): the Christmas songs never air.
  const musicItems = special || quoteItems.length ? [] : (input.musicBeds ?? []).filter((b) => b.durationSec > 0 && b.kind === "music_bed" && booked(b));
  const music = fillerBag("music_bed", musicItems);
  // Strict level matching, and only lessons that can fit an hour (so every cycle can finish).
  const levelLessons = (level: Level) =>
    input.lessons.filter((l) => usable(l) && l.kind === "lesson" && l.level === level && l.durationSec <= capacity + EPS);
  /** The level's pool for today: every lesson booked for today's weekday (all-7-day lessons included).
   * Fresh each day (never carried over), so 00:00 starts a full cycle in a seeded order. */
  const lessonsOf = (level: Level) => bag(lessonDayKey(level, weekday, input.dayIndex, week) + (special ? `:${special.id}` : ""), levelLessons(level));
  /** 12:00: the day's single repeat in a new shuffled order. A first cycle still unfinished at noon (more lessons
   * than 3 hours hold) runs on instead, so no lesson repeats before every lesson aired. */
  let secondHalf = false;
  const startSecondHalf = () => {
    if (secondHalf) return;
    secondHalf = true;
    if (special) return; // a small pool simply keeps rotating: a restart at noon would repeat some lessons early
    for (const level of LEVELS) {
      const b = lessonsOf(level);
      if (b.cycleNumber > 0 || b.done) b.newCycle();
    }
  };
  const nextLesson = (level: Level, maxSec: number, avoid: string | null): AssetInfo | null => lessonsOf(level).next(maxSec, avoid);

  const fromSec = Math.max(0, Math.min(DAY_SEC, input.fromSec ?? 0));
  const slots: PlannedSlot[] = [];
  // Replay kept slots so the rotation knows what already aired today.
  for (const k of [...(input.keep ?? [])].sort((x, y) => x.startSec - y.startSec)) {
    if (k.startSec >= fromSec - EPS) continue;
    if (k.startSec >= HALF_DAY_SEC - EPS) startSecondHalf();
    slots.push(k);
    if (!k.assetId) continue;
    if (k.kind === "lesson") {
      for (const level of LEVELS) lessonsOf(level).mark(k.assetId);
    }
    else if (k.kind === "station_id") ids.mark(k.assetId);
    else if (k.kind === "phrase") phrases.mark(k.assetId);
    else if (k.kind === "quote") for (const level of LEVELS) quotesOf(level).mark(k.assetId);
    else if (k.kind === "music_bed") music.mark(k.assetId);
  }

  let cursor = fromSec;
  /** Special days: every level's lessons for every half hour left today (§22), planned once. What aired this morning counts. */
  let specialPlans: Map<number, AssetInfo[]> | null = null;
  const specialPlan = (): Map<number, AssetInfo[]> => {
    if (specialPlans) return specialPlans;
    const halves: HalfHour[] = [];
    for (let at = Math.ceil(fromSec / HALF_HOUR_SEC - EPS) * HALF_HOUR_SEC; at < DAY_SEC; ) {
      const top = at % 3600 === 0;
      const lengthSec = special?.byHour && top ? 3600 : HALF_HOUR_SEC;
      // Every hour has room for a quote, and every lesson for the filler before it (§28).
      const quote = top || special?.byHour ? quoteExtra(levelAt(at)) : 0;
      halves.push({ startSec: at, level: levelAt(at), lengthSec, eachSec: shortSec, roomSec: lengthSec - TIME_CHECK_SEC - quote });
      at += lengthSec;
    }
    const aired = slots.flatMap((s) => (s.kind === "lesson" && s.assetId ? [{ assetId: s.assetId, startSec: s.startSec }] : []));
    specialPlans = planStrictRotation(`${input.dayIndex}:${special?.id}`, new Map(LEVELS.map((l) => [l, levelLessons(l)])), aired, halves);
    return specialPlans;
  };
  const prev = () => slots[slots.length - 1]?.assetId ?? null;
  const place = (asset: AssetInfo, durationSec = asset.durationSec) => {
    slots.push({ id: `auto-${input.dayIndex}-${Math.round(cursor * 1000)}`, kind: asset.kind, assetId: asset.id, startSec: cursor, durationSec });
    cursor = Math.round((cursor + durationSec) * 1000) / 1000;
  };
  /** After quotes nothing loops: the station IDs and phrases that together end closest to the announcement. */
  const fillAfterQuotes = (end: number) => {
    for (;;) {
      const fit = new ShuffleBag("fill", [...ids.unplayed(), ...phrases.unplayed()].filter((a) => a.id !== prev())).takeBest(end - cursor);
      if (fit.length === 0) break;
      for (const filler of fit) {
        (filler.kind === "phrase" ? phrases : ids).mark(filler.id);
        place(filler);
      }
    }
    if (end - cursor > EPS) place(input.bed, end - cursor);
  };
  const fillRest = (hourEnd: number) => {
    if (special || quoteItems.length > 0) return fillAfterQuotes(hourEnd);
    const sting = ids.next(hourEnd - cursor, prev());
    if (sting) place(sting);
    if (music.size > 0 && hourEnd - cursor > EPS) {
      const mb = music.next() ?? music.unplayed()[0] ?? null;
      if (mb) place(mb, hourEnd - cursor);
    }
    // No music bed: alternate station IDs and phrases while any fits ("never long silence if fillers exist").
    let turn = 0;
    while (hourEnd - cursor > EPS) {
      const first = turn++ % 2 === 0 ? phrases : ids;
      const second = first === phrases ? ids : phrases;
      const filler = first.next(hourEnd - cursor, prev()) ?? second.next(hourEnd - cursor, prev());
      if (!filler) break;
      place(filler);
    }
    if (hourEnd - cursor > EPS) place(input.bed, hourEnd - cursor);
  };

  /** One hour with the time announcement at :00 and :30 (§20): lessons are chosen so they END before each half hour, never cut.
   * Only a lesson too long for half an hour crosses :30; then the announcement airs at the next break and says that time. */
  const timeCheckHere = (hourEnd: number) => {
    if (hourEnd - cursor < TIME_CHECK_SEC - EPS) return;
    slots.push({ id: `auto-${input.dayIndex}-${Math.round(cursor * 1000)}`, kind: "time", assetId: null, startSec: cursor, durationSec: TIME_CHECK_SEC });
    cursor = Math.round((cursor + TIME_CHECK_SEC) * 1000) / 1000;
  };
  // ---- One filler at a time (§28): exactly one between two lessons, kinds alternating; which one is chosen at the end. ----
  const isLastFiller = () => {
    const last = [...slots].reverse().find((s) => s.kind !== "time" && s.kind !== "bed");
    return last && last.kind !== "lesson" ? last.kind : null;
  };
  const lastFillerKind = () => [...slots].reverse().find((s) => isFillerKind(s.kind))?.kind ?? null;
  const longestOf = (items: readonly AssetInfo[]) => Math.max(0, ...items.map((a) => a.durationSec));
  const quotesAt = (level: Level) => quoteItems.filter((q) => q.level === level);
  const poolOf = (kind: SegmentKind, level: Level) => (kind === "station_id" ? stationIdItems : kind === "phrase" ? phraseItems : quotesAt(level));
  /** Room every lesson leaves for the filler before it, and the extra a quote needs. */
  const shortSec = Math.max(longestOf(stationIdItems), longestOf(phraseItems));
  const quoteExtra = (level: Level) => Math.max(0, longestOf(quotesAt(level)) - shortSec);
  /** The kinds before `count` lessons: never the same kind as the one before, the kinds this hour still lacks first, then as
   * much of `room` as possible. The first lesson gets none when a filler was the last thing heard. */
  const chooseKinds = (count: number, level: Level, room: number, hourStart: number): (SegmentKind | null)[] => {
    const kinds = FILLER_KINDS.filter((k) => poolOf(k, level).length > 0);
    const cost = new Map(kinds.map((k) => [k, longestOf(poolOf(k, level))]));
    const heard = new Set(slots.filter((s) => s.startSec >= hourStart - EPS).map((s) => s.kind));
    let best: { list: (SegmentKind | null)[]; score: number } = { list: Array.from({ length: count }, () => null), score: -Infinity };
    const go = (list: (SegmentKind | null)[], prevKind: SegmentKind | null, left: number) => {
      if (list.length === count) {
        const had = new Set(list);
        const missing = FILLER_KINDS.reduce((n, k) => n + (had.has(k) && !heard.has(k) ? (k === "quote" ? 4000 : 2000) : 0), 0);
        // Station ID first, at the top of the hour, when it makes no other difference.
        const score = missing + list.filter(Boolean).length * 1000 - left + (list[0] === "station_id" && !heard.has("station_id") ? 1 : 0);
        if (score > best.score + EPS) best = { list, score };
        return;
      }
      if (list.length === 0 && isLastFiller() !== null) return go([null], prevKind, left);
      for (const k of kinds) if (k !== prevKind && cost.get(k)! <= left + EPS) go([...list, k], k, left - cost.get(k)!);
      go([...list, null], prevKind, left);
    };
    go([], lastFillerKind(), room);
    return best.list;
  };
  /** Lessons with their fillers up to `end`; `timeAfter` = the lesson after which the :30 announcement airs;
   * `tight` = the last lesson ends exactly at `end`. The fillers are
   * places only (longest length of their kind) until `settle` chooses them. */
  const blocks: { from: number; to: number; endSec: number; tight: boolean }[] = [];
  const layOut = (lessons: readonly AssetInfo[], end: number, level: Level, hourStart: number, timeAfter = -1, tight = false) => {
    const from = slots.length;
    const room = end - cursor - lessons.reduce((n, l) => n + l.durationSec, 0) - (timeAfter >= 0 ? TIME_CHECK_SEC : 0);
    const kinds = chooseKinds(lessons.length, level, room, hourStart);
    for (const [i, lesson] of lessons.entries()) {
      const kind = kinds[i];
      if (kind) {
        slots.push({ id: "", kind, assetId: null, startSec: cursor, durationSec: longestOf(poolOf(kind, level)) });
        cursor += longestOf(poolOf(kind, level));
      }
      place(lesson);
      if (i === timeAfter) timeCheckHere(end);
    }
    blocks.push({ from, to: slots.length, endSec: end, tight });
    cursor = end;
  };
  /** Chooses every filler of the rest of the day, then writes the blocks with their real lengths. What is left of a block is
   * shared out as short pauses around the fillers and lessons, never one long hole. */
  const settle = () => {
    const places = slots.filter((s) => s.startSec >= fromSec - EPS && isFillerKind(s.kind) && s.assetId === null);
    const heardToday = slots.filter((s) => isFillerKind(s.kind) && s.assetId !== null);
    const pools = new Map<string, { items: readonly AssetInfo[]; at: PlannedSlot[] }>();
    for (const p of places) {
      const level = levelAt(p.startSec);
      const key = p.kind === "quote" ? `quote:${level}` : p.kind;
      const pool = pools.get(key) ?? { items: poolOf(p.kind, level), at: [] };
      pool.at.push(p);
      pools.set(key, pool);
    }
    const yesterday = readFillerMemory(rotation, input.dayIndex);
    const chosen = new Map<PlannedSlot, AssetInfo>();
    for (const [key, pool] of pools) {
      const today = heardToday.flatMap((s) => {
        const item = pool.items.find((a) => a.id === s.assetId);
        return item ? [{ key: fillerKey(item), startSec: s.startSec }] : [];
      });
      const seed = `${key}:w${week ?? 0}:${weekday}:d${input.dayIndex}${special ? `:${special.id}` : ""}`;
      assignFillers(seed, pool.items, pool.at.map((p) => p.startSec), today, yesterday).forEach((item, i) => chosen.set(pool.at[i]!, item));
    }
    const out: PlannedSlot[] = [];
    let at = 0;
    const push = (s: Omit<PlannedSlot, "id">) => {
      out.push({ ...s, id: `auto-${input.dayIndex}-${Math.round(s.startSec * 1000)}` });
      at = Math.round((s.startSec + s.durationSec) * 1000) / 1000;
    };
    let next = 0;
    for (const block of blocks) {
      out.push(...slots.slice(next, block.from));
      next = block.to;
      const items = slots.slice(block.from, block.to).map((s) => {
        const item = chosen.get(s);
        return item ? { ...s, assetId: item.id, durationSec: item.durationSec } : s;
      });
      const last = out[out.length - 1];
      at = items[0]?.startSec ?? (last ? last.startSec + last.durationSec : fromSec);
      const free = block.endSec - at - items.reduce((n, s) => n + s.durationSec, 0);
      const pause = items.length > 0 && free > PAUSE_SPLIT_SEC && !block.tight ? Math.floor((free / items.length) * 1000) / 1000 : 0;
      for (const [i, s] of items.entries()) {
        if (block.tight && i === items.length - 1 && free > EPS) push({ kind: "bed", assetId: input.bed.id, startSec: at, durationSec: Math.round((block.endSec - s.durationSec - at) * 1000) / 1000 });
        push({ kind: s.kind, assetId: s.assetId, startSec: at, durationSec: s.durationSec });
        const rest = i === items.length - 1 ? Math.round((block.endSec - at) * 1000) / 1000 : pause;
        if (rest > EPS) push({ kind: "bed", assetId: input.bed.id, startSec: at, durationSec: rest });
      }
      if (items.length === 0 && block.endSec - at > EPS) push({ kind: "bed", assetId: input.bed.id, startSec: at, durationSec: block.endSec - at });
    }
    out.push(...slots.slice(next));
    slots.splice(0, slots.length, ...out);
  };
  /** Lessons a new round must not open with (§17): heard in the last 11 hours, else 7 hours, else only the last item. */
  const avoidRecent = (): ReadonlySet<string>[] => {
    const since = (gap: number) => new Set(slots.filter((s) => s.kind === "lesson" && s.assetId && s.startSec > cursor - gap).map((s) => s.assetId!));
    const last = prev();
    return [...REPEAT_GAPS_SEC.map(since), new Set(last ? [last] : [])];
  };
  /** The level's lessons, those that aired the fewest times today first. */
  const lessonsDue = (level: Level): ShuffleBag => {
    const plays = new Map<string, number>();
    for (const s of slots) if (s.kind === "lesson" && s.assetId) plays.set(s.assetId, (plays.get(s.assetId) ?? 0) + 1);
    const pool = lessonsOf(level);
    pool.catchUp(plays);
    return pool;
  };
  /** Special days with long lessons (`byHour`): the hour's lessons are chosen together. The :30 announcement airs at :30
   * exactly when the lessons can be split there; else at the first break after it (§20.2), never inside a lesson. */
  const programLongHour = (level: Level, hourStart: number) => {
    const hourEnd = hourStart + 3600;
    const middle = hourStart + HALF_HOUR_SEC;
    const whole = fromSec < middle - EPS;
    const planned = specialPlan().get(whole ? hourStart : middle) ?? [];
    const length = (list: readonly AssetInfo[]) => list.reduce((n, a) => n + a.durationSec + shortSec, 0);
    timeCheckHere(hourEnd);
    if (!whole) return layOut(planned, hourEnd, level, hourStart);
    // Split at :30: both halves must hold their lessons with their fillers, one of them a quote too, and neither may be mostly empty.
    const split = planned.map((_, k) => k + 1).find((k) => {
      const free = [middle - cursor - length(planned.slice(0, k)), HALF_HOUR_SEC - TIME_CHECK_SEC - length(planned.slice(k))];
      return Math.min(...free) >= -EPS && Math.max(...free) >= quoteExtra(level) - EPS && Math.max(...free) <= HALF_HOUR_SEC / 3;
    });
    if (split !== undefined) {
      layOut(planned.slice(0, split), middle, level, hourStart);
      timeCheckHere(hourEnd);
      return layOut(planned.slice(split), hourEnd, level, hourStart);
    }
    // One piece: the announcement airs at the first break after :30.
    let at = cursor;
    const crossing = planned.findIndex((l) => (at += l.durationSec + shortSec) >= middle - EPS);
    layOut(planned, hourEnd, level, hourStart, crossing);
  };
  const programTimedHour = (level: Level, hourStart: number) => {
    if (special?.byHour) return programLongHour(level, hourStart);
    const hourEnd = hourStart + 3600;
    for (const half of [0, 1]) {
      if (half === 0 && fromSec >= hourStart + HALF_HOUR_SEC - EPS) continue; // re-planned from :30
      const end = half === 0 ? hourStart + HALF_HOUR_SEC : hourEnd;
      if (cursor > end - TIME_CHECK_SEC + EPS) continue;
      timeCheckHere(hourEnd);
      if (special) {
        layOut(specialPlan().get(hourStart + half * HALF_HOUR_SEC) ?? [], end, level, hourStart);
        continue;
      }
      const pool = lessonsDue(level);
      // Every hour has a quote (§24): when the first half had no time for one, the second half keeps some free.
      const quoted = slots.some((s) => s.kind === "quote" && s.startSec >= hourStart - EPS);
      const keepFree = half === 1 && !quoted ? quoteExtra(level) : 0;
      const [first, startSec] = [slots.length, cursor];
      while (pool.size > 0) {
        // Best: a filler before every lesson, and the hour's quote. Fillers give way before a lesson does: with too little time
        // for that the lessons still air, with fewer or shorter fillers, and in the last resort without this hour's quote.
        const room = end - cursor;
        const due = lessonsDue(level);
        const quoteSec = keepFree > 0 ? longestOf(quotesAt(level)) : 0;
        const plans = [
          due.bestOf(room - (slots.length - first) * shortSec - keepFree, avoidRecent(), shortSec),
          ...(room > FILL_LOSS_SEC ? [due.bestOf(room - quoteSec, avoidRecent()), due.bestOf(room, avoidRecent())] : []),
        ];
        const length = (list: readonly AssetInfo[]) => list.reduce((n, a) => n + a.durationSec, 0);
        const most = Math.max(...plans.map(length));
        const fit = plans.find((p) => length(p) >= most - FILL_LOSS_SEC)!;
        if (fit.length === 0) break;
        for (const lesson of fit) pool.mark(lesson.id);
        for (const lesson of fit) place(lesson);
      }
      const byId = new Map(levelLessons(level).map((l) => [l.id, l]));
      const lessons = slots.splice(first).map((s) => byId.get(s.assetId!)!);
      cursor = startSec;
      if (half === 0 && lessons.length === 0 && pool.size > 0) {
        // Too long for half an hour: it crosses :30, and the announcement airs when it ends.
        const long = pool.next(hourEnd - cursor - TIME_CHECK_SEC - shortSec, prev()) ?? pool.next(hourEnd - cursor - TIME_CHECK_SEC, prev());
        if (long) {
          layOut([long], cursor + long.durationSec + (isLastFiller() === null ? shortSec : 0), level, hourStart, -1, true);
          if (cursor < end) cursor = end;
          continue;
        }
      }
      layOut(lessons, end, level, hourStart);
    }
  };

  for (let h = Math.floor(fromSec / 3600); h < 24; h++) {
    const hourStart = h * 3600;
    const hourEnd = hourStart + 3600;
    if (cursor < hourStart) cursor = hourStart;
    if (hourStart >= HALF_DAY_SEC) startSecondHalf();
    const level = levelAt(hourStart);
    if (input.timeCheck) {
      programTimedHour(level, hourStart);
      continue;
    }
    const id = ids.next(hourEnd - cursor, prev());
    if (id) place(id);
    const phrase = phrases.next(hourEnd - cursor, prev());
    if (phrase) place(phrase);
    if (lessonsOf(level).size === 0) {
      // No lessons of this level: never another level's lessons. A music bed, else the silent bed.
      const mb = music.size > 0 ? (music.next() ?? music.unplayed()[0] ?? null) : null;
      if (hourEnd - cursor > EPS) place(mb ?? input.bed, hourEnd - cursor);
      continue;
    }
    for (let lesson = nextLesson(level, hourEnd - cursor, prev()); lesson; lesson = nextLesson(level, hourEnd - cursor, prev())) place(lesson);
    fillRest(hourEnd);
  }
  if (input.timeCheck) settle();

  // Fillers carry across days; lesson pools are per day (seeded), so their state is not kept.
  const end: RotationState = {};
  for (const [key, st] of Object.entries(rotation)) if (!key.startsWith("lesson:")) end[key] = st;
  for (const [key, b] of bags) if (!key.startsWith("lesson:")) end[key] = b.state();
  if (input.timeCheck) end[FILLER_MEMORY_KEY] = fillerMemory(slots, input.dayIndex, [...input.stationIds, ...input.phrases, ...(input.quotes ?? [])]);
  return { slots, rotation: end };
}

/** Programs a whole day from fresh cycles (or from `rotation`). See autoProgramDayWithState. */
export function autoProgramDay(input: AutoProgramInput): PlannedSlot[] {
  return autoProgramDayWithState(input).slots;
}

/** Runs the rotation through days without keeping their slots (days nobody requested still advance the cycles). */
export function advanceRotation(
  fromDayIndex: number,
  toDayIndexExclusive: number,
  rotation: RotationState,
  library: Omit<AutoProgramInput, "dayIndex" | "rotation" | "keep" | "fromSec">,
): RotationState {
  let state = rotation;
  for (let d = fromDayIndex; d < toDayIndexExclusive; d++) state = autoProgramDayWithState({ ...library, dayIndex: d, rotation: state }).rotation;
  return state;
}

export interface RepeatAudit {
  level: Level;
  /** Different lessons that air this day, and how many times lessons air in all. */
  lessons: number;
  airings: number;
  /** Repeats that came while another lesson of the level had aired fewer times: must be 0. */
  early: number;
  /** Shortest time from one start of a lesson to its next start; null = nothing repeats. */
  closestSec: number | null;
}

/** Checks a day's lesson rotation, level by level: no lesson may repeat before all the others of its level have aired (§17, §22). */
export function auditRepeats(slots: readonly Pick<PlannedSlot, "kind" | "assetId" | "startSec">[]): RepeatAudit[] {
  return LEVELS.map((level) => {
    const aired = slots.filter((s) => s.kind === "lesson" && s.assetId && levelAt(s.startSec) === level).sort((a, b) => a.startSec - b.startSec);
    const plays = new Map(aired.map((s) => [s.assetId!, 0]));
    const last = new Map<string, number>();
    let early = 0;
    let closestSec: number | null = null;
    for (const { assetId, startSec } of aired) {
      const id = assetId!;
      if (plays.get(id)! > Math.min(...plays.values())) early++;
      const before = last.get(id);
      if (before !== undefined) closestSec = Math.min(closestSec ?? Infinity, startSec - before);
      plays.set(id, plays.get(id)! + 1);
      last.set(id, startSec);
    }
    return { level, lessons: plays.size, airings: aired.length, early, closestSec };
  });
}

export interface DayViolation {
  kind: "discontinuity" | "back-to-back" | "level" | "day" | "week";
  atSec: number;
  detail: string;
}

/** Checks a built day against the healing invariant, the no-back-to-back-repeat rule and (given the
 * assets) strict level matching. */
export function validateDay(day: readonly Segment[], assets?: ReadonlyMap<string, AssetInfo>, weekday?: Weekday, weeks?: DayWeeks, special: Special | null = null): DayViolation[] {
  const violations: DayViolation[] = [];
  try {
    assertContiguous(day);
  } catch (e) {
    violations.push({ kind: "discontinuity", atSec: 0, detail: e instanceof Error ? e.message : String(e) });
  }
  for (let i = 0; i < day.length; i++) {
    const seg = day[i]!;
    const asset = assets?.get(seg.assetId);
    if (asset && !levelFits(asset, seg.startSec, seg.durationSec)) {
      violations.push({ kind: "level", atSec: seg.startSec, detail: `${seg.title} (${asset.level ?? "no level"}) airs in a ${levelAt(seg.startSec)} hour` });
    }
    const own = asset ? specialOfTitle(asset.title) : null;
    if (asset && own && own.id !== special?.id) violations.push({ kind: "day", atSec: seg.startSec, detail: `${seg.title} airs outside the ${own.label}` });
    if (asset && !own && !dayFits(asset, weekday)) {
      violations.push({ kind: "day", atSec: seg.startSec, detail: `${seg.title} (${daysLabel(asset.days)}) airs on a ${weekday}` });
    }
    if (asset && !own && weeks && !weekFits(asset, weekAtSec(weeks, seg.startSec))) {
      violations.push({ kind: "week", atSec: seg.startSec, detail: `${seg.title} (week ${asset.week ?? "none"}) airs in week ${weekAtSec(weeks, seg.startSec)}` });
    }
    if (isLoopingKind(seg.kind)) continue;
    if (i > 0 && seg.assetId === day[i - 1]!.assetId) {
      violations.push({ kind: "back-to-back", atSec: seg.startSec, detail: `${seg.title} airs twice in a row` });
    }
  }
  return violations;
}

export interface HourSlot {
  startUTCms: number;
  level: Level;
  isNow: boolean;
}

/** The current hour and the following ones, as absolute instants (render them in any time zone). */
export function upcomingHours(clock: DayClock, epochUTCms: number, count = 24): HourSlot[] {
  const currentHourStart = dayStartUTCms(clock.dayIndex, epochUTCms) + Math.floor(clock.secondsOfDay / 3600) * 3_600_000;
  return Array.from({ length: count }, (_, i) => {
    const startUTCms = currentHourStart + i * 3_600_000;
    const c = dayClock(startUTCms, epochUTCms);
    return { startUTCms, level: levelAt(c.secondsOfDay), isNow: i === 0 };
  });
}

/** "14:00" in the listener's own zone (timeZone undefined = the device zone). */
export function formatLocalTime(utcMs: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(utcMs);
}

// ---------------------------------------------------------------------------
// 6. Time labels (rendered in the station time zone, never in components)
// ---------------------------------------------------------------------------

/** "14:05" — wall-clock time in the station zone for a point in a station day. */
export function formatStationTime(
  dayIndex: number,
  secondsOfDay: number,
  epochUTCms: number,
  timeZone: string,
  withSeconds = false,
): string {
  const utcMs = dayStartUTCms(dayIndex, epochUTCms) + Math.floor(secondsOfDay) * 1000;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hourCycle: "h23",
  }).format(utcMs);
}

/** "Fri 18 Dec" — the station day's date in the station zone. */
export function formatStationDate(dayIndex: number, epochUTCms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" })
    .format(dayStartUTCms(dayIndex, epochUTCms) + DAY_MS / 2)
    .replace(",", "");
}

/** "14:05:30" — a template position (seconds from station midnight) as a clock reading. */
export function formatClock(secondsOfDay: number): string {
  const s = Math.min(DAY_SEC, Math.max(0, Math.floor(secondsOfDay)));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** "33 h 20 min" or "12 min" — a total amount of audio. */
export function formatHours(totalSec: number): string {
  if (totalSec > 0 && totalSec < 59.5) return `${Math.max(1, Math.round(totalSec))} s`;
  const min = Math.max(0, Math.round(totalSec / 60));
  const h = Math.floor(min / 60);
  return h > 0 ? `${h} h ${min % 60} min` : `${min} min`;
}

/** "3:25" or "1:02:03" — a length of time. */
export function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

// ---------------------------------------------------------------------------
// 7. Live time announcement (§20): Brasília and US Eastern time, daylight saving included
// ---------------------------------------------------------------------------

export const BRASILIA_TZ = "America/Sao_Paulo";
export const EASTERN_TZ = "America/New_York";

/** "10:30 PM" in a time zone (daylight saving comes from the zone's own rules). */
export function clockTime12(utcMs: number, timeZone: string): string {
  // Some engines put a narrow no-break space before AM/PM: a plain space keeps every browser and the server identical.
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit", hour12: true }).format(utcMs).replace(/\s/g, " ");
}

export interface TimeCheck {
  brasilia: string;
  eastern: string;
  sentence: string;
}

/** The announcement for one instant: the same words for every listener. */
export function timeCheckAt(utcMs: number): TimeCheck {
  const brasilia = clockTime12(utcMs, BRASILIA_TZ);
  const eastern = clockTime12(utcMs, EASTERN_TZ);
  return { brasilia, eastern, sentence: `Coming to you live from Brazil, it is ${brasilia} Brasília Time, or ${eastern} Eastern for our listeners in the States.` };
}

/** The announcement a "time" segment makes: the time at which it starts, whenever a listener joins. */
export function timeCheckOf(seg: { startSec: number }, dayIndex: number, epochUTCms: number): TimeCheck {
  return timeCheckAt(dayStartUTCms(dayIndex, epochUTCms) + Math.floor(seg.startSec) * 1000);
}
