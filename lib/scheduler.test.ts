import { describe, expect, it } from "vitest";
import {
  cefrLabel,
  LEVEL_CEFR,
  DAY_MS,
  DAY_SEC,
  RotationPool,
  assertContiguous,
  audioOffsetSec,
  LEVELS,
  autoProgramDay,
  buildDay,
  canSeek,
  dayClock,
  dayStartUTCms,
  findSegmentIndex,
  formatClock,
  formatLocalTime,
  levelAt,
  levelFits,
  nextLevelStartSec,
  upcomingHours,
  formatDuration,
  formatHours,
  formatStationDate,
  formatStationTime,
  resolveDaySlots,
  resolvePlayback,
  seededRandom,
  stationState,
  validateDay,
  type AssetInfo,
  type PlannedSlot,
  type Segment,
} from "@/lib/scheduler";

// 2026-01-01 00:00 in America/Sao_Paulo = 03:00 UTC.
const EPOCH = Date.UTC(2026, 0, 1, 3, 0, 0);
const TZ = "America/Sao_Paulo";

const bed: AssetInfo = { id: "bed", kind: "bed", title: "Station bed", artist: null, durationSec: 60, weight: 0, level: null };
const asset = (id: string, durationSec: number, extra: Partial<AssetInfo> = {}): AssetInfo => ({
  id,
  kind: "lesson",
  level: "beginner", // hour 0 is a Beginner hour, where the buildDay tests place their slots
  title: id,
  artist: `artist-${id}`,
  durationSec,
  weight: 1,
  ...extra,
});
const slot = (id: string, startSec: number, durationSec: number, assetId: string | null = id, kind: PlannedSlot["kind"] = "lesson"): PlannedSlot => ({
  id,
  kind,
  assetId,
  startSec,
  durationSec,
});
const mapOf = (...assets: AssetInfo[]) => new Map(assets.map((a) => [a.id, a]));

describe("day clock", () => {
  it("starts day 0 at the epoch", () => {
    expect(dayClock(EPOCH, EPOCH)).toEqual({ dayIndex: 0, secondsOfDay: 0 });
  });

  it("computes day index and seconds of day", () => {
    const c = dayClock(EPOCH + DAY_MS * 352 + 14 * 3600_000 + 5 * 60_000 + 500, EPOCH);
    expect(c.dayIndex).toBe(352);
    expect(c.secondsOfDay).toBeCloseTo(14 * 3600 + 300.5, 6);
  });

  it("handles times before the epoch with a positive second of day", () => {
    expect(dayClock(EPOCH - 1000, EPOCH)).toEqual({ dayIndex: -1, secondsOfDay: DAY_SEC - 1 });
  });

  it("maps a day index back to its UTC start", () => {
    expect(dayStartUTCms(3, EPOCH)).toBe(EPOCH + 3 * DAY_MS);
  });

  it("is identical for every listener at the same instant", () => {
    const now = EPOCH + 123_456_789;
    expect(dayClock(now, EPOCH)).toEqual(dayClock(now, EPOCH));
  });
});

describe("buildDay and gap healing", () => {
  it("fills an empty plan with one looping bed", () => {
    const day = buildDay([], new Map(), bed);
    expect(day).toHaveLength(1);
    expect(day[0]).toMatchObject({ kind: "bed", startSec: 0, endSec: DAY_SEC, loop: true, healed: "gap" });
  });

  it("replaces a missing asset with the bed for the planned duration", () => {
    const day = buildDay([slot("a", 0, 200, "deleted")], new Map(), bed);
    expect(day[0]).toMatchObject({ kind: "bed", assetId: "bed", endSec: 200, healed: "missing" });
    assertContiguous(day);
  });

  it("fills holes and the remainder of a short file with bed", () => {
    const day = buildDay([slot("a", 0, 200), slot("b", 300, 100)], mapOf(asset("a", 180), asset("b", 100)), bed);
    expect(day.map((s) => [s.id, s.startSec, s.endSec, s.healed])).toEqual([
      ["a", 0, 180, null],
      ["gap-180", 180, 300, "gap"],
      ["b", 300, 400, null],
      ["gap-400", 400, DAY_SEC, "gap"],
    ]);
  });

  it("shifts later items when a file runs long, and resolves overlaps", () => {
    const day = buildDay([slot("a", 0, 200), slot("b", 200, 100)], mapOf(asset("a", 230), asset("b", 100)), bed);
    expect(day[1]).toMatchObject({ id: "b", startSec: 230, endSec: 330, healed: "shifted" });
    assertContiguous(day);
  });

  it("trims at midnight and drops what starts after it", () => {
    const day = buildDay(
      [slot("a", DAY_SEC - 100, 300), slot("b", DAY_SEC - 50, 100)],
      mapOf(asset("a", 300), asset("b", 100)),
      bed,
    );
    expect(day.at(-1)).toMatchObject({ id: "a", endSec: DAY_SEC, durationSec: 100, healed: "trimmed" });
    expect(day.find((s) => s.id === "b")).toBeUndefined();
    assertContiguous(day);
  });

  it("keeps a planned bed at its planned length and loops it", () => {
    const day = buildDay([slot("bed-slot", 0, DAY_SEC, "bed", "bed")], mapOf(bed), bed);
    expect(day).toHaveLength(1);
    expect(day[0]).toMatchObject({ id: "bed-slot", loop: true, healed: null, endSec: DAY_SEC });
  });

  it("sorts unordered slots", () => {
    const day = buildDay([slot("b", 100, 100), slot("a", 0, 100)], mapOf(asset("a", 100), asset("b", 100)), bed);
    expect(day.slice(0, 2).map((s) => s.id)).toEqual(["a", "b"]);
  });

  it("lets a today-only override replace the template", () => {
    const template = [slot("t", 0, 100)];
    const override = [slot("o", 0, 100)];
    expect(resolveDaySlots(template, override)).toBe(override);
    expect(resolveDaySlots(template, null)).toBe(template);
  });

  it("rejects non-contiguous days", () => {
    const broken = [{ startSec: 0, endSec: 10 }, { startSec: 11, endSec: DAY_SEC }] as Segment[];
    expect(() => assertContiguous(broken)).toThrow();
    expect(() => assertContiguous([])).toThrow();
  });
});

describe("station state", () => {
  const day = buildDay(
    [slot("a", 0, 180), slot("b", 180, 240), slot("tail", 420, DAY_SEC - 420, "bed", "bed")],
    mapOf(asset("a", 180), asset("b", 240), bed),
    bed,
  );
  const durations = new Map([["a", 180], ["b", 240], ["bed", 60]]);

  it("finds segments by binary search at every boundary", () => {
    expect(findSegmentIndex(day, 0)).toBe(0);
    expect(findSegmentIndex(day, 179.999)).toBe(0);
    expect(findSegmentIndex(day, 180)).toBe(1);
    expect(findSegmentIndex(day, DAY_SEC - 0.001)).toBe(2);
    expect(findSegmentIndex(day, DAY_SEC)).toBe(-1);
  });

  it("returns current, seek offset, remaining and next", () => {
    const s = stationState({ dayIndex: 5, secondsOfDay: 200 }, day, null, durations);
    expect(s.current.id).toBe("b");
    expect(s.seekOffsetSec).toBe(20);
    expect(s.remainingSec).toBe(220);
    expect(s.next?.id).toBe("tail");
  });

  it("wraps next into the following day at the end of the day", () => {
    const tomorrowFirst = { ...day[0]!, id: "tomorrow" };
    const s = stationState({ dayIndex: 5, secondsOfDay: DAY_SEC - 1 }, day, tomorrowFirst, durations);
    expect(s.next?.id).toBe("tomorrow");
  });

  it("loops the bed file inside a long bed segment", () => {
    const s = stationState({ dayIndex: 0, secondsOfDay: 420 + 125 }, day, null, durations);
    expect(s.seekOffsetSec).toBe(125);
    expect(s.audioOffsetSec).toBe(5);
    expect(audioOffsetSec(day[0]!, 50, 180)).toBe(50);
  });
});

describe("seek rules", () => {
  const day = buildDay([slot("a", 0, 600)], mapOf(asset("a", 600)), bed);

  it("never allows seeking forward by default", () => {
    expect(canSeek(100, 50)).toBe(false);
    expect(canSeek(50, 100)).toBe(true);
    expect(canSeek(100, 100)).toBe(true);
    expect(canSeek(-1, 100)).toBe(false);
    expect(canSeek(100, 50, true)).toBe(true);
  });

  it("plays aired items as catch-up", () => {
    expect(resolvePlayback(day, 120, 1000)).toMatchObject({ mode: "catchup", offsetSec: 120, segment: { id: "a" } });
  });

  it("snaps back to live at or past the live point", () => {
    expect(resolvePlayback(day, 1000, 1000)).toEqual({ mode: "live" });
    expect(resolvePlayback(day, 2000, 1000)).toEqual({ mode: "live" });
    expect(resolvePlayback(day, -5, 1000)).toEqual({ mode: "live" });
  });
});

describe("rotation pools", () => {
  const items = Array.from({ length: 10 }, (_, i) => asset(`j${i}`, 5 + i, { kind: "station_id" }));

  it("plays every item once before repeating, never back to back", () => {
    const pool = new RotationPool(items, seededRandom(7));
    const picks = Array.from({ length: 50 }, () => pool.next()!.id);
    for (let round = 0; round < 5; round++) {
      expect(new Set(picks.slice(round * 10, round * 10 + 10)).size).toBe(10);
    }
    for (let i = 1; i < picks.length; i++) expect(picks[i]).not.toBe(picks[i - 1]);
  });

  it("respects a maximum length and returns null when nothing fits", () => {
    const pool = new RotationPool(items, seededRandom(1));
    expect(pool.next(6)!.durationSec).toBeLessThanOrEqual(6);
    expect(new RotationPool(items, seededRandom(1)).next(1)).toBeNull();
    expect(new RotationPool([], seededRandom(1)).next()).toBeNull();
  });
});

describe("autoProgramDay (learning blocks)", () => {
  // 4 levels × 40 lessons of 4–8 min, plus station IDs and level-tagged phrases.
  const lessons = LEVELS.flatMap((level) =>
    Array.from({ length: 40 }, (_, i) => asset(`${level}-${i}`, 240 + ((i * 37) % 240), { kind: "lesson", level, artist: null })),
  );
  const stationIds = Array.from({ length: 6 }, (_, i) => asset(`id${i}`, 8 + i, { kind: "station_id", artist: null }));
  const phrases = LEVELS.flatMap((level) =>
    Array.from({ length: 3 }, (_, i) => asset(`ph-${level}-${i}`, 45 + i * 5, { kind: "phrase", level, artist: null })),
  );
  const all = mapOf(bed, ...lessons, ...stationIds, ...phrases);
  const program = (dayIndex: number, overrides: Partial<Parameters<typeof autoProgramDay>[0]> = {}) =>
    buildDay(autoProgramDay({ dayIndex, lessons, stationIds, phrases, bed, ...overrides }), all, bed);
  const levelOf = (assetId: string) => all.get(assetId)?.level ?? null;

  it("is deterministic per day and differs between days", () => {
    const ids = (d: Segment[]) => d.map((s) => s.assetId).join();
    expect(ids(program(10))).toBe(ids(program(10)));
    expect(ids(program(10))).not.toBe(ids(program(11)));
  });

  it("never leaves a gap, shift or trim for the healer to fix", () => {
    const day = program(3);
    assertContiguous(day);
    expect(day.filter((s) => s.healed !== null)).toEqual([]);
    expect(validateDay(day)).toEqual([]);
  });

  it("runs the hour clock: station ID at :00, then the Phrase of the Hour, and never a promo", () => {
    const day = program(4);
    for (let h = 0; h < 24; h++) {
      const i = day.findIndex((s) => s.startSec === h * 3600);
      expect(day[i]?.kind).toBe("station_id");
      expect(day[i + 1]?.kind).toBe("phrase");
    }
    expect(day.some((s) => s.kind === "promo")).toBe(false);
  });

  it("airs only lessons of the hour's level", () => {
    for (const s of program(5)) {
      if (s.kind !== "lesson") continue;
      expect(levelOf(s.assetId)).toBe(levelAt(s.startSec));
    }
  });

  it("does not repeat a lesson in the day while unplayed ones of that level fit", () => {
    const day = program(6);
    for (const level of LEVELS) {
      const aired = day.filter((s) => s.kind === "lesson" && levelOf(s.assetId) === level).map((s) => s.assetId);
      const firstRepeat = aired.findIndex((id, i) => aired.indexOf(id) < i);
      if (firstRepeat >= 0) expect(new Set(aired.slice(0, firstRepeat)).size).toBe(40);
    }
  });

  it("when a level's pool is used up, replays the least recently played lesson first", () => {
    const small = LEVELS.flatMap((level) => [0, 1, 2].map((i) => asset(`s-${level}-${i}`, 600, { kind: "lesson", level, artist: null })));
    const lookup = mapOf(bed, ...small, ...stationIds, ...phrases);
    const day = buildDay(autoProgramDay({ dayIndex: 1, lessons: small, stationIds, phrases, bed }), lookup, bed);
    assertContiguous(day);
    const beginner = day.filter((s) => s.kind === "lesson" && s.assetId.startsWith("s-beginner")).map((s) => s.assetId);
    expect(beginner.length).toBeGreaterThan(6);
    // After the first full round, the order cycles: each lesson's next airing follows the other two.
    for (let i = 3; i < beginner.length; i++) expect(beginner[i]).toBe(beginner[i - 3]);
  });

  it("never falls back to untagged lessons or another level, and never auto-programs weight 0", () => {
    const untagged = Array.from({ length: 30 }, (_, i) => asset(`u${i}`, 300, { kind: "lesson", level: null, artist: null }));
    const lib = [...lessons, ...untagged, asset("zero", 300, { kind: "lesson", level: "beginner", weight: 0 })];
    const lookup = mapOf(bed, ...lib, ...stationIds, ...phrases);
    const day = buildDay(autoProgramDay({ dayIndex: 2, lessons: lib, stationIds, phrases, bed }), lookup, bed);
    expect(day.some((s) => s.assetId.startsWith("u"))).toBe(false);
    expect(day.some((s) => s.assetId === "zero")).toBe(false);
  });

  it("closes windows with a royalty-free music bed when one is uploaded", () => {
    const musicBed = asset("mb", 120, { kind: "music_bed", artist: null, weight: 1 });
    const lookup = mapOf(bed, musicBed, ...lessons, ...stationIds, ...phrases);
    const day = buildDay(autoProgramDay({ dayIndex: 7, lessons, stationIds, phrases, musicBeds: [musicBed], bed }), lookup, bed);
    assertContiguous(day);
    expect(day.some((s) => s.assetId === "mb")).toBe(true);
    expect(day.some((s) => s.assetId === "bed")).toBe(false);
  });

  it("still fills the day with no station IDs, phrases or lessons at all", () => {
    for (const lib of [lessons, []]) {
      const day = buildDay(autoProgramDay({ dayIndex: 8, lessons: lib, stationIds: [], phrases: [], bed }), all, bed);
      assertContiguous(day);
      expect(day.filter((s) => s.healed !== null)).toEqual([]);
    }
  });
});

describe("STRICT LEVEL MATCHING (permanent invariant, CLAUDE.md §13)", () => {
  const lessons = LEVELS.flatMap((level) =>
    Array.from({ length: 12 }, (_, i) => asset(`${level}-${i}`, 300 + i * 20, { kind: "lesson", level, artist: null })),
  );
  const phrases = LEVELS.map((level) => asset(`ph-${level}`, 50, { kind: "phrase", level, artist: null }));
  const stationIds = [asset("id0", 10, { kind: "station_id", artist: null }), asset("id1", 12, { kind: "station_id", artist: null })];
  const levelled = (day: Segment[]) => day.filter((s) => s.kind === "lesson");

  it("(a) every hour contains only assets of exactly that hour's level", () => {
    for (const dayIndex of [0, 1, 2, 30, 365]) {
      const all = mapOf(bed, ...lessons, ...phrases, ...stationIds);
      const day = buildDay(autoProgramDay({ dayIndex, lessons, stationIds, phrases, bed }), all, bed);
      expect(validateDay(day, all)).toEqual([]);
      for (let h = 0; h < 24; h++) {
        const inHour = levelled(day).filter((s) => Math.floor(s.startSec / 3600) === h);
        expect(inHour.length).toBeGreaterThan(0);
        for (const s of inHour) {
          expect(all.get(s.assetId)!.level).toBe(levelAt(h * 3600));
          expect(Math.floor((s.endSec - 1e-6) / 3600)).toBe(h); // never spills into the next hour
        }
      }
    }
  });

  it("(b) retagging an asset removes it from wrong-level hours after re-programming", () => {
    const before = mapOf(bed, ...lessons, ...phrases, ...stationIds);
    const target = "beginner-0";
    const oldSlots = autoProgramDay({ dayIndex: 9, lessons, stationIds, phrases, bed });
    expect(buildDay(oldSlots, before, bed).some((s) => s.assetId === target && levelAt(s.startSec) === "beginner")).toBe(true);

    // The owner retags the lesson to Advanced in the Library.
    const retagged = lessons.map((l) => (l.id === target ? { ...l, level: "advanced" as const } : l));
    const after = mapOf(bed, ...retagged, ...phrases, ...stationIds);

    // Even before re-programming, the stale saved day never airs it in a Beginner hour: the bed airs instead.
    const stale = buildDay(oldSlots, after, bed);
    expect(stale.some((s) => s.assetId === target && levelAt(s.startSec) !== "advanced")).toBe(false);
    expect(stale.some((s) => s.healed === "level")).toBe(true);

    // Re-programming places it only in Advanced hours.
    const fresh = buildDay(autoProgramDay({ dayIndex: 9, lessons: retagged, stationIds, phrases, bed }), after, bed);
    const placed = fresh.filter((s) => s.assetId === target);
    expect(placed.length).toBeGreaterThan(0);
    expect(placed.every((s) => levelAt(s.startSec) === "advanced")).toBe(true);
    expect(validateDay(fresh, after)).toEqual([]);
  });

  it("(c) a level with no lessons gets no other level's lessons: only the hour clock, then the silent station bed", () => {
    const noIntermediate = lessons.filter((l) => l.level !== "intermediate");
    const all = mapOf(bed, ...noIntermediate, ...phrases, ...stationIds);
    const day = buildDay(autoProgramDay({ dayIndex: 4, lessons: noIntermediate, stationIds, phrases, bed }), all, bed);
    assertContiguous(day);
    for (let h = 2; h < 24; h += 4) {
      const inHour = day.filter((s) => s.startSec < (h + 1) * 3600 && s.endSec > h * 3600);
      expect(inHour.map((s) => s.kind)).toEqual(["station_id", "phrase", "bed"]);
      expect(inHour[0]!.startSec).toBe(h * 3600);
      expect(inHour[2]).toMatchObject({ assetId: "bed", endSec: (h + 1) * 3600 });
    }
    // With no station IDs or phrases at all, the whole hour is the silent bed.
    const bare = buildDay(autoProgramDay({ dayIndex: 4, lessons: noIntermediate, stationIds: [], phrases: [], bed }), all, bed);
    expect(bare.filter((s) => s.startSec < 3 * 3600 && s.endSec > 2 * 3600).map((s) => [s.kind, s.startSec, s.endSec])).toEqual([["bed", 7200, 10800]]);
  });

  it("station IDs, Phrases of the Hour and music beds have no level: they play in every hour at their fixed places", () => {
    const musicBed = asset("mb", 120, { kind: "music_bed", artist: null });
    const all = mapOf(bed, musicBed, ...lessons, ...phrases, ...stationIds);
    const day = buildDay(autoProgramDay({ dayIndex: 6, lessons, stationIds, phrases, musicBeds: [musicBed], bed }), all, bed);
    expect(validateDay(day, all)).toEqual([]);
    const phraseLevels = new Set<string | null>();
    for (let h = 0; h < 24; h++) {
      const i = day.findIndex((s) => s.startSec === h * 3600);
      expect(day[i]?.kind).toBe("station_id"); // :00
      expect(day[i + 1]?.kind).toBe("phrase"); // right after
      expect(day[i + 1]?.level).toBeNull();
      phraseLevels.add(all.get(day[i + 1]!.assetId)!.level);
    }
    expect(phraseLevels.size).toBeGreaterThan(1); // phrases tagged long ago still rotate through every hour
    // A phrase placed by hand in any hour is fine.
    expect(levelFits({ kind: "phrase", level: "beginner" }, 3 * 3600, 50)).toBe(true);
  });

  it("buildDay airs the bed instead of a lesson in the wrong hour, an untagged lesson, or one spilling into the next hour", () => {
    const b = asset("b", 300, { level: "beginner" });
    const u = asset("u", 300, { level: null });
    const day = buildDay([slot("wrong", 3600, 300, "b"), slot("untagged", 0, 300, "u"), slot("spill", 3500, 300, "b")], mapOf(b, u), bed);
    expect(day.find((s) => s.id === "wrong")).toMatchObject({ kind: "bed", assetId: "bed", healed: "level" });
    expect(day.find((s) => s.id === "untagged")).toMatchObject({ kind: "bed", healed: "level" });
    expect(day.find((s) => s.id === "spill")).toMatchObject({ kind: "bed", healed: "level" });
    expect(day.some((s) => s.assetId === "b" || s.assetId === "u")).toBe(false);
  });

  it("keeps hour boundaries exact even when float lengths add up (e.g. 0.1 + 0.2)", () => {
    const parts = Array.from({ length: 36 }, (_, i) => asset(`p${i}`, 99.99999999999 + (i % 3) * 1e-12, { kind: "station_id" }));
    const slots = parts.map((p, i) => slot(`s${i}`, i * 100, p.durationSec, p.id, "station_id"));
    const day = buildDay([...slots, slot("next", 3600, 300, "e")], mapOf(...parts, asset("e", 300, { level: "elementary" })), bed);
    expect(day.find((s) => s.id === "next")).toMatchObject({ startSec: 3600, assetId: "e", level: "elementary" });
    for (const s of day) expect(s.startSec).toBe(Math.round(s.startSec * 1000) / 1000);
  });

  it("levelFits allows level-free kinds anywhere and lessons only inside their own hour", () => {
    expect(levelFits({ kind: "station_id", level: null }, 3600, 10)).toBe(true);
    expect(levelFits({ kind: "lesson", level: "elementary" }, 3600, 3600)).toBe(true);
    expect(levelFits({ kind: "lesson", level: "elementary" }, 3600, 3601)).toBe(false);
    expect(levelFits({ kind: "phrase", level: "beginner" }, 3600, 10)).toBe(true);
    expect(levelFits({ kind: "music_bed", level: null }, 3600, 600)).toBe(true);
    expect(levelFits({ kind: "lesson", level: null }, 0, 10)).toBe(false);
  });
});

describe("validateDay", () => {
  it("reports the same item airing twice in a row", () => {
    const day = buildDay([slot("a", 0, 200), slot("a2", 200, 200, "a")], mapOf(asset("a", 200)), bed);
    expect(validateDay(day)).toMatchObject([{ kind: "back-to-back", atSec: 200 }]);
  });
});

describe("time labels in the station zone", () => {
  it("formats station wall-clock times", () => {
    expect(formatStationTime(0, 0, EPOCH, TZ)).toBe("00:00");
    expect(formatStationTime(352, 14 * 3600 + 305, EPOCH, TZ)).toBe("14:05");
    expect(formatStationTime(0, 59.9, EPOCH, TZ, true)).toBe("00:00:59");
  });

  it("formats the station date", () => {
    expect(formatStationDate(0, EPOCH, TZ)).toBe("Thu 1 Jan");
    expect(formatStationDate(351, EPOCH, TZ)).toBe("Fri 18 Dec");
  });

  it("formats durations", () => {
    expect(formatDuration(205)).toBe("3:25");
    expect(formatDuration(3723)).toBe("1:02:03");
    expect(formatDuration(-4)).toBe("0:00");
    expect(formatHours(120_000)).toBe("33 h 20 min");
    expect(formatHours(719)).toBe("12 min");
    expect(formatHours(41.2)).toBe("41 s");
    expect(formatHours(0)).toBe("0 min");
    expect(formatClock(14 * 3600 + 5 * 60 + 30.9)).toBe("14:05:30");
    expect(formatClock(0)).toBe("00:00:00");
  });
});

describe("learning levels", () => {
  it("cycles beginner → advanced every 4 hours, 6 times a day", () => {
    expect(levelAt(0)).toBe("beginner");
    expect(levelAt(3599)).toBe("beginner");
    expect(levelAt(3600)).toBe("elementary");
    expect(levelAt(2 * 3600 + 5)).toBe("intermediate");
    expect(levelAt(3 * 3600)).toBe("advanced");
    expect(levelAt(4 * 3600)).toBe("beginner");
    expect(levelAt(23 * 3600 + 3599)).toBe("advanced");
    const perLevel = new Map<string, number>();
    for (let h = 0; h < 24; h++) perLevel.set(levelAt(h * 3600), (perLevel.get(levelAt(h * 3600)) ?? 0) + 1);
    expect([...perLevel.values()]).toEqual([6, 6, 6, 6]);
  });

  it("finds when the next level starts", () => {
    expect(nextLevelStartSec(0)).toBe(3600);
    expect(nextLevelStartSec(3599.5)).toBe(3600);
    expect(nextLevelStartSec(23 * 3600 + 10)).toBe(DAY_SEC);
  });

  it("lists upcoming hours across midnight as absolute instants", () => {
    const clock = dayClock(EPOCH + 22 * 3_600_000 + 1234, EPOCH);
    const hours = upcomingHours(clock, EPOCH, 4);
    expect(hours.map((h) => h.level)).toEqual(["intermediate", "advanced", "beginner", "elementary"]);
    expect(hours[0]).toMatchObject({ startUTCms: EPOCH + 22 * 3_600_000, isNow: true });
    expect(hours[2]!.startUTCms).toBe(EPOCH + DAY_MS);
  });

  it("formats local times in any zone", () => {
    expect(formatLocalTime(EPOCH, "America/Sao_Paulo")).toBe("00:00");
    expect(formatLocalTime(EPOCH, "Europe/London")).toBe("03:00");
    expect(formatLocalTime(EPOCH, "Asia/Tokyo")).toBe("12:00");
  });
});

describe("CEFR labels", () => {
  it("maps every level to its CEFR bands", () => {
    expect(cefrLabel("beginner")).toBe("A1");
    expect(cefrLabel("elementary")).toBe("A2");
    expect(cefrLabel("intermediate")).toBe("B1–B2");
    expect(cefrLabel("advanced")).toBe("C1–C2");
  });
  it("covers A1 to C2 exactly once, in order", () => {
    expect(Object.values(LEVEL_CEFR).flat()).toEqual(["A1", "A2", "B1", "B2", "C1", "C2"]);
  });
});
