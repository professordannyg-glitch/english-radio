// The 4-week rotation (permanent invariant, CLAUDE.md §19). Pure: no DB, no Date.now().
// One week is active at a time. Every Monday 00:00 station time the next week starts, but only if it is ready;
// otherwise the current week plays again and the Studio says why. The owner can switch weeks by hand.
import {
  DAY_SEC,
  LESSONS_PER_LEVEL_DAY,
  LEVEL_DAY_MIN_SEC,
  LEVELS,
  LEVEL_LABELS,
  WEEKDAYS,
  WEEKDAY_LABELS,
  WEEKS,
  autoProgramDayWithState,
  dayFits,
  lessonCapacitySec,
  weekAtSec,
  weekFits,
  weekdayOf,
  type AssetInfo,
  type AutoProgramInput,
  type AutoProgramResult,
  type DayWeeks,
  type Level,
  type Week,
  type Weekday,
} from "./scheduler.ts";
import { specialOfDay, specialOfTitle, type Special } from "./specials.ts";

/** "start" = first week when the system began; "auto" = Monday advance; "held" = the next week wasn't ready, so this one repeats; "manual" = set in the Studio. */
export type WeekSource = "start" | "auto" | "held" | "manual";

/** From this moment on, `week` is active (until the next change). */
export interface WeekChange {
  dayIndex: number;
  fromSec: number;
  week: Week;
  source: WeekSource;
  reason?: string | null;
}

export function isWeek(value: unknown): value is Week {
  return (WEEKS as readonly unknown[]).includes(value);
}

/** 1 → 2 → 3 → 4 → 1. */
export function nextWeek(week: Week): Week {
  return WEEKS[WEEKS.indexOf(week) + 1] ?? 1;
}

export function isMonday(dayIndex: number, epochUTCms: number): boolean {
  return weekdayOf(dayIndex, epochUTCms) === "mon";
}

/** The first Monday after this day. */
export function nextMonday(dayIndex: number, epochUTCms: number): number {
  return dayIndex + 7 - WEEKDAYS.indexOf(weekdayOf(dayIndex, epochUTCms));
}

const inOrder = (changes: readonly WeekChange[]) => [...changes].sort((a, b) => a.dayIndex - b.dayIndex || a.fromSec - b.fromSec);

/** The change in force at a moment; null before the first one. */
export function changeAt(changes: readonly WeekChange[], dayIndex: number, sec: number): WeekChange | null {
  let found: WeekChange | null = null;
  for (const c of inOrder(changes)) if (c.dayIndex < dayIndex || (c.dayIndex === dayIndex && c.fromSec <= sec)) found = c;
  return found;
}

/** The active week at a moment (Week 1 before any record exists). */
export function weekAt(changes: readonly WeekChange[], dayIndex: number, sec: number): Week {
  return changeAt(changes, dayIndex, sec)?.week ?? 1;
}

/** The active week through one station day. */
export function weeksOfDay(changes: readonly WeekChange[], dayIndex: number): DayWeeks {
  const out: { fromSec: number; week: Week }[] = [{ fromSec: 0, week: weekAt(changes, dayIndex, 0) }];
  for (const c of inOrder(changes)) {
    if (c.dayIndex === dayIndex && c.fromSec > 0 && c.fromSec < DAY_SEC && c.week !== out[out.length - 1]!.week) out.push({ fromSec: c.fromSec, week: c.week });
  }
  return out;
}

/** Monday 00:00: the next week if it is ready, else the current one again. Never a third choice. */
export function decideMonday(current: Week, nextReadiness: Pick<WeekReadiness, "ready" | "blockers">, autoDaily = true): Omit<WeekChange, "dayIndex" | "fromSec"> {
  if (!autoDaily) return { week: current, source: "held", reason: "Auto-program every day is off" };
  if (nextReadiness.ready) return { week: nextWeek(current), source: "auto", reason: null };
  return { week: current, source: "held", reason: nextReadiness.blockers.slice(0, 5).join(" · ") };
}

/** The Monday decisions missing up to `dayIndex` (a decided or hand-set Monday is never decided again). */
export function missingMondays(
  changes: readonly WeekChange[],
  dayIndex: number,
  epochUTCms: number,
  readinessOf: (week: Week) => Pick<WeekReadiness, "ready" | "blockers">,
  autoDaily = true,
): WeekChange[] {
  const first = inOrder(changes)[0];
  if (!first) return [];
  const known = [...changes];
  const added: WeekChange[] = [];
  for (let m = nextMonday(first.dayIndex, epochUTCms); m <= dayIndex; m += 7) {
    if (known.some((c) => c.dayIndex === m && c.fromSec === 0)) continue;
    const current = weekAt(known, m - 1, DAY_SEC);
    const change: WeekChange = { dayIndex: m, fromSec: 0, ...decideMonday(current, readinessOf(nextWeek(current)), autoDaily) };
    known.push(change);
    added.push(change);
  }
  return added;
}

/** The special that really airs on a day (§22): only when all four levels have a lesson for it, else the normal week plays. */
export function specialOnAir(dayIndex: number, epochUTCms: number, lessons: readonly AssetInfo[]): Special | null {
  const special = specialOfDay(dayIndex, epochUTCms);
  if (!special) return null;
  const has = (level: Level) => lessons.some((l) => l.kind === "lesson" && l.level === level && l.weight > 0 && l.durationSec > 0 && specialOfTitle(l.title)?.id === special.id);
  return LEVELS.every(has) ? special : null;
}

/** Programs a day whose active week may change at an hour boundary: each part uses only its own week's audio.
 * A special day (§22) uses only the special's audio, and hands the weeks' rotations on unchanged. */
export function programDay(input: Omit<AutoProgramInput, "week">, weeks: DayWeeks): AutoProgramResult {
  const from = input.fromSec ?? 0;
  let keep = input.keep ?? [];
  let result: AutoProgramResult = { slots: [...keep], rotation: input.rotation ?? {} };
  const special = specialOnAir(input.dayIndex, input.epochUTCms ?? 0, input.lessons);
  if (special) {
    // What the active week already aired today (before a special that starts mid-day) still counts in its rotation.
    const { rotation } = keep.length ? autoProgramDayWithState({ ...input, week: weekAtSec(weeks, from), keep, fromSec: DAY_SEC }) : result;
    return autoProgramDayWithState({ ...input, week: weekAtSec(weeks, from), special, keep, rotation });
  }
  for (const [i, part] of weeks.entries()) {
    const end = weeks[i + 1]?.fromSec ?? DAY_SEC;
    if (end <= from) continue; // this part already aired
    result = autoProgramDayWithState({ ...input, week: part.week, keep, fromSec: Math.max(from, part.fromSec), rotation: result.rotation });
    keep = result.slots.filter((s) => s.startSec < end - 1e-6);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Readiness: may this week go on air? (owner rule, 22 Dec 2026)
// Every day and level needs ALL of: 15 lessons, 180 minutes, station IDs, a Phrase of the Day, and for
// every lesson a transcript with Portuguese whose sync is proven. Anything missing = Not Ready.
// ---------------------------------------------------------------------------

export interface DayFillers {
  stationIds: number;
  phrases: number;
  /** Quotes of this level and day (§24). Shown only: they never count for Ready. */
  quotes: number;
}

export interface WeekCell {
  weekday: Weekday;
  level: Level;
  /** Different lessons booked for this week, day and level that can air (each counts once, although it airs twice). */
  count: number;
  /** Their total audio length. */
  haveSec: number;
  missingSec: number;
  fillers: DayFillers;
  noTranscript: number;
  noPortuguese: number;
  notProven: number;
  /** Exactly what is missing; empty = Ready. */
  missing: string[];
  ready: boolean;
}

/** What the week check needs to know about a lesson's transcript. */
export interface TranscriptFacts {
  portuguese: boolean;
  /** Exact times on every line, and this version's sync proven on this lesson's audio (§19). */
  proven: boolean;
}

export interface WeekReadiness {
  week: Week;
  cells: WeekCell[];
  ready: boolean;
  /** Reasons the week can't start by itself. */
  blockers: string[];
  /** A level has no lessons at all on some day: the week can't be started even by hand. */
  hasEmpty: boolean;
  lessons: number;
  noTranscript: number;
  notProven: number;
}

/** "41 min": minutes rounded up, so 0 is never shown while something is missing. */
export const missingMinutes = (sec: number) => Math.ceil(sec / 60 - 1e-9);
/** Total minutes rounded down to 0.1, so 179.99 never looks like 180. */
export const totalMinutes = (sec: number) => Math.floor(sec / 6 + 1e-9) / 10;

export function weekReadiness(week: Week, assets: readonly AssetInfo[], transcripts: ReadonlyMap<string, TranscriptFacts>): WeekReadiness {
  // A special's audio airs only on its own date (§22), so it never counts for a week.
  const mine = assets.filter((a) => a.kind !== "bed" && specialOfTitle(a.title) === null && weekFits(a, week) && a.weight > 0 && a.durationSec > 0);
  const cells: WeekCell[] = [];
  const blockers: string[] = [];
  const airing = new Map<string, TranscriptFacts | undefined>();

  for (const weekday of WEEKDAYS) {
    const today = mine.filter((a) => dayFits(a, weekday));
    const ids = today.filter((a) => a.kind === "station_id");
    const phrases = today.filter((a) => a.kind === "phrase");
    const fillers = { stationIds: ids.length, phrases: phrases.length };
    const noFillers = [
      ...(fillers.stationIds ? [] : ["no station IDs"]),
      ...(fillers.phrases ? [] : ["no Phrase of the Day"]),
    ];
    if (noFillers.length) blockers.push(`${WEEKDAY_LABELS[weekday]}: ${noFillers.join(", ")}`);
    const room = lessonCapacitySec(ids, phrases, true);
    for (const level of LEVELS) {
      // Lessons too long for an hour never air, so they don't count.
      const pool = today.filter((a) => a.kind === "lesson" && a.level === level && a.durationSec <= room);
      for (const l of pool) airing.set(l.id, transcripts.get(l.id));
      const haveSec = pool.reduce((n, l) => n + l.durationSec, 0);
      const missingSec = Math.max(0, LEVEL_DAY_MIN_SEC - haveSec);
      const facts = pool.map((l) => transcripts.get(l.id));
      const noTranscript = facts.filter((t) => !t).length;
      const noPortuguese = facts.filter((t) => t && !t.portuguese).length;
      const notProven = facts.filter((t) => t && !t.proven).length;
      const own =
        pool.length === 0
          ? ["no lessons"]
          : [
              ...(pool.length < LESSONS_PER_LEVEL_DAY ? [`${pool.length} of ${LESSONS_PER_LEVEL_DAY} lessons`] : []),
              ...(missingSec > 0 ? [`${missingMinutes(missingSec)} min missing (${totalMinutes(haveSec)} of ${LEVEL_DAY_MIN_SEC / 60})`] : []),
              ...(noTranscript ? [`${noTranscript} without a transcript`] : []),
              ...(noPortuguese ? [`${noPortuguese} without Portuguese`] : []),
              ...(notProven ? [`${notProven} with sync not proven`] : []),
            ];
      if (own.length) blockers.push(`${WEEKDAY_LABELS[weekday]} ${LEVEL_LABELS[level]}: ${own.join(", ")}`);
      const missing = [...own, ...noFillers];
      cells.push({ weekday, level, count: pool.length, haveSec, missingSec, fillers: { ...fillers, quotes: today.filter((a) => a.kind === "quote" && a.level === level).length }, noTranscript, noPortuguese, notProven, missing, ready: missing.length === 0 });
    }
  }

  const facts = [...airing.values()];
  return {
    week, cells, blockers,
    ready: cells.every((c) => c.ready),
    hasEmpty: cells.some((c) => c.count === 0),
    lessons: airing.size,
    noTranscript: facts.filter((t) => !t).length,
    notProven: facts.filter((t) => t && !t.proven).length,
  };
}

/** Whether the owner may start this week by hand: refused with an empty day+level, a confirmation when anything else is missing. */
export function manualSwitch(readiness: WeekReadiness, confirmed: boolean): { ok: true } | { ok: false; needsConfirm: boolean; error: string } {
  if (readiness.hasEmpty) {
    const empty = readiness.blockers.filter((b) => b.endsWith(": no lessons"));
    return { ok: false, needsConfirm: false, error: `Week ${readiness.week} can't start: ${empty.slice(0, 4).join(", ")}${empty.length > 4 ? ` and ${empty.length - 4} more` : ""}.` };
  }
  if (!readiness.ready && !confirmed) return { ok: false, needsConfirm: true, error: `Week ${readiness.week} isn't complete: ${readiness.blockers.slice(0, 5).join("; ")}.` };
  return { ok: true };
}
