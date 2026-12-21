import { describe, expect, it } from "vitest";
import {
  cefrLabel,
  LEVEL_CEFR,
  DAY_MS,
  DAY_SEC,
  ShuffleBag,
  autoProgramDayWithState,
  advanceRotation,
  cycleOrder,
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
  stationState,
  validateDay,
  ALL_DAYS,
  dayBit,
  daysFromList,
  daysLabel,
  daysList,
  lessonsForDay,
  halfDayFit,
  lessonCapacitySec,
  LESSONS_PER_LEVEL_DAY,
  weekdayOf,
  WEEKDAYS,
  type AssetInfo,
  type PlannedSlot,
  type RotationState,
  type Segment,
  type Weekday,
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

describe("ShuffleBag", () => {
  const items = Array.from({ length: 10 }, (_, i) => asset(`j${i}`, 5 + i, { kind: "station_id" }));

  it("plays every item once before repeating, and each cycle has a new seeded order", () => {
    const bag = new ShuffleBag("station_id", items);
    const picks = Array.from({ length: 50 }, () => bag.next()!.id);
    for (let round = 0; round < 5; round++) expect(new Set(picks.slice(round * 10, round * 10 + 10)).size).toBe(10);
    expect(picks.slice(0, 10)).not.toEqual(picks.slice(10, 20));
    // Same pool, same cycle → same order for everyone.
    expect(Array.from({ length: 10 }, ((b) => () => b.next()!.id)(new ShuffleBag("station_id", items)))).toEqual(picks.slice(0, 10));
  });

  it("respects a maximum length, avoids the item airing just before, and never starts a cycle early", () => {
    const bag = new ShuffleBag("station_id", items);
    expect(bag.next(6)!.durationSec).toBeLessThanOrEqual(6);
    expect(new ShuffleBag("station_id", items).next(1)).toBeNull();
    expect(new ShuffleBag("station_id", []).next()).toBeNull();
    const one = new ShuffleBag("x", [items[0]!]);
    expect(one.next()!.id).toBe("j0");
    expect(one.next(Infinity, "j0")).toBeNull();
    // 9 played, the last one doesn't fit: null, and the cycle does not restart.
    const b = new ShuffleBag("station_id", items, { cycle: 3, played: items.filter((i) => i.id !== "j9").map((i) => i.id) });
    expect(b.next(10)).toBeNull();
    expect(b.state().cycle).toBe(3);
    expect(b.next()!.id).toBe("j9");
  });

  it("drops deleted items and puts new items in the current cycle's unplayed set", () => {
    const b = new ShuffleBag("station_id", [...items.slice(1), asset("new", 7, { kind: "station_id" })], { cycle: 2, played: ["j0", "j1", "j2"] });
    expect(b.state().played).toEqual(["j1", "j2"]); // j0 was deleted
    expect(b.unplayed().map((a) => a.id)).toContain("new");
    expect(b.unplayed()).toHaveLength(8);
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

  it("is deterministic, and the next day continues the rotation (so it sounds different)", () => {
    const ids = (d: Segment[]) => d.map((s) => s.assetId).join();
    expect(ids(program(10))).toBe(ids(program(10)));
    const day1 = autoProgramDayWithState({ dayIndex: 10, lessons, stationIds, phrases, bed });
    const day2 = autoProgramDayWithState({ dayIndex: 11, lessons, stationIds, phrases, bed, rotation: day1.rotation });
    expect(day2.slots.map((s) => s.assetId).join()).not.toBe(day1.slots.map((s) => s.assetId).join());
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

  it("when a level's pool is used up, a new shuffled cycle plays all of it again", () => {
    const small = LEVELS.flatMap((level) => [0, 1, 2].map((i) => asset(`s-${level}-${i}`, 600, { kind: "lesson", level, artist: null })));
    const lookup = mapOf(bed, ...small, ...stationIds, ...phrases);
    const day = buildDay(autoProgramDay({ dayIndex: 1, lessons: small, stationIds, phrases, bed }), lookup, bed);
    assertContiguous(day);
    expect(validateDay(day, lookup)).toEqual([]);
    const beginner = day.filter((s) => s.kind === "lesson" && s.assetId.startsWith("s-beginner")).map((s) => s.assetId);
    expect(beginner.length).toBeGreaterThan(6);
    for (let i = 0; i + 3 <= beginner.length; i += 3) expect(new Set(beginner.slice(i, i + 3)).size).toBe(3);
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

describe("SHUFFLE-BAG ROTATION (permanent invariant, CLAUDE.md §14)", () => {
  // Uneven lesson lengths per level, so hours fit different numbers of lessons.
  const lessons = LEVELS.flatMap((level, li) =>
    Array.from({ length: 7 + li * 3 }, (_, i) => asset(`${level}-${i}`, 300 + ((i * 97 + li * 31) % 600), { kind: "lesson", level, artist: null })),
  );
  const stationIds = Array.from({ length: 6 }, (_, i) => asset(`id${i}`, 8 + i, { kind: "station_id", artist: null }));
  const phrases = Array.from({ length: 6 }, (_, i) => asset(`ph${i}`, 15 + i, { kind: "phrase", artist: null }));
  const library = { lessons, stationIds, phrases, bed };
  const all = mapOf(bed, ...lessons, ...stationIds, ...phrases);

  /** Chains `days` days from fresh cycles, like the station does, and returns every aired item in order. */
  const airDays = (days: number, lib: { lessons: AssetInfo[]; stationIds: AssetInfo[]; phrases: AssetInfo[]; bed: AssetInfo } = library, first = 100) => {
    let rotation = {};
    const aired: { day: number; seg: Segment }[] = [];
    const lookup = mapOf(lib.bed, ...lib.lessons, ...lib.stationIds, ...lib.phrases);
    for (let d = first; d < first + days; d++) {
      const r = autoProgramDayWithState({ ...lib, dayIndex: d, rotation });
      rotation = r.rotation;
      const day = buildDay(r.slots, lookup, lib.bed);
      expect(validateDay(day, lookup)).toEqual([]);
      for (const seg of day) aired.push({ day: d, seg });
    }
    return aired;
  };
  const sequence = (aired: { seg: Segment }[], pick: (s: Segment) => boolean) => aired.filter((a) => pick(a.seg)).map((a) => a.seg.assetId);
  /** Splits a sequence into consecutive cycles of the pool size; every full cycle must be a permutation of the pool. */
  const expectCycles = (seq: string[], pool: string[]) => {
    expect(seq.length).toBeGreaterThan(pool.length * 2);
    for (let i = 0; i + pool.length <= seq.length; i += pool.length) {
      expect([...seq.slice(i, i + pool.length)].sort()).toEqual([...pool].sort());
    }
  };

  it("no lesson repeats within a cycle, for every level, in each 12-hour half of 5 days (each half starts a fresh cycle)", () => {
    const aired = airDays(5);
    for (const level of LEVELS) {
      const pool = lessons.filter((l) => l.level === level).map((l) => l.id);
      for (let d = 100; d < 105; d++) {
        for (const half of [0, 1]) {
          const seq = sequence(aired.filter((a) => a.day === d && Math.floor(a.seg.startSec / 43_200) === half), (s) => s.kind === "lesson" && s.level === level);
          for (let i = 0; i + pool.length <= seq.length; i += pool.length) expect([...seq.slice(i, i + pool.length)].sort()).toEqual([...pool].sort());
          const firstRepeat = seq.findIndex((id, i) => seq.indexOf(id) < i);
          if (firstRepeat >= 0) expect(firstRepeat).toBeGreaterThanOrEqual(pool.length);
        }
      }
    }
  });

  it("a new cycle starts only after the full pool aired, and each cycle has a new order", () => {
    const aired = airDays(1);
    const pool = lessons.filter((l) => l.level === "elementary").map((l) => l.id); // 10 lessons: they repeat within a half
    const seq = sequence(aired, (s) => s.kind === "lesson" && s.level === "elementary" && s.startSec < 43_200);
    const firstRepeat = seq.findIndex((id, i) => seq.indexOf(id) < i);
    expect(firstRepeat).toBe(pool.length); // the first repeat comes exactly after the whole pool
    expect(seq.slice(0, pool.length)).not.toEqual(seq.slice(pool.length, pool.length * 2));
  });

  it("station IDs and Phrases of the Hour never repeat before all of them have played", () => {
    const aired = airDays(3);
    expectCycles(sequence(aired, (s) => s.kind === "station_id"), stationIds.map((a) => a.id));
    expectCycles(sequence(aired, (s) => s.kind === "phrase"), phrases.map((a) => a.id));
  });

  it("a newly uploaded lesson airs in both halves of the next day", () => {
    const fresh = asset("beginner-new", 420, { kind: "lesson", level: "beginner", artist: null });
    const day2 = autoProgramDayWithState({ ...library, lessons: [...lessons, fresh], dayIndex: 201 });
    const at = day2.slots.filter((s) => s.assetId === "beginner-new").map((s) => s.startSec);
    expect(at.some((t) => t < 43_200)).toBe(true);
    expect(at.some((t) => t >= 43_200)).toBe(true);
  });

  it("re-planning the rest of today keeps what aired and adds a new upload in the coming hours", () => {
    const start = autoProgramDayWithState({ ...library, dayIndex: 300 });
    const fromSec = 10 * 3600;
    const fresh = asset("elementary-new", 400, { kind: "lesson", level: "elementary", artist: null });
    const re = autoProgramDayWithState({ ...library, lessons: [...lessons, fresh], dayIndex: 300, keep: start.slots, fromSec });
    expect(re.slots.filter((s) => s.startSec < fromSec)).toEqual(start.slots.filter((s) => s.startSec < fromSec));
    expect(re.slots.some((s) => s.assetId === "elementary-new" && s.startSec >= fromSec)).toBe(true);
    const day = buildDay(re.slots, mapOf(...all.values(), fresh), bed);
    expect(validateDay(day, mapOf(...all.values(), fresh))).toEqual([]);
  });

  it("a deleted lesson leaves the cycle cleanly: the next day never plays it and stays valid", () => {
    const day1 = autoProgramDayWithState({ ...library, dayIndex: 400 });
    const gone = "intermediate-0";
    const lessons2 = lessons.filter((l) => l.id !== gone);
    const day2 = autoProgramDayWithState({ ...library, lessons: lessons2, dayIndex: 401, rotation: day1.rotation });
    expect(day2.slots.some((s) => s.assetId === gone)).toBe(false);
    expect(Object.keys(day2.rotation).some((k) => k.startsWith("lesson:"))).toBe(false); // lesson pools are per day
    const lookup = mapOf(bed, ...lessons2, ...stationIds, ...phrases);
    expect(validateDay(buildDay(day2.slots, lookup, bed), lookup)).toEqual([]);
  });

  it("fills the end of an hour with station IDs / phrases, never another level and never long silence", () => {
    const aired = airDays(2);
    // Silence only for a remainder too short for any unplayed filler: never longer than one station ID or phrase.
    const longest = Math.max(...[...stationIds, ...phrases].map((a) => a.durationSec));
    for (const { seg } of aired) {
      if (seg.kind === "bed") expect(seg.durationSec).toBeLessThan(longest);
      if (seg.kind === "lesson") expect(seg.level).toBe(levelAt(seg.startSec));
    }
  });

  it("days nobody requested still advance the rotation (advanceRotation = chaining the days)", () => {
    const a = advanceRotation(500, 503, {}, library);
    let r = {};
    for (let d = 500; d < 503; d++) r = autoProgramDayWithState({ ...library, dayIndex: d, rotation: r }).rotation;
    expect(a).toEqual(r);
  });

  it("cycle orders are seeded by pool and cycle only, so every listener and every server agrees", () => {
    expect(cycleOrder("lesson:beginner", 4, ["c", "a", "b"])).toEqual(cycleOrder("lesson:beginner", 4, ["b", "c", "a"]));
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

describe("WEEKDAYS PER LEVEL (permanent invariant, CLAUDE.md §16)", () => {
  // EPOCH is Thursday 1 Jan 2026, so day 4 is the first Monday.
  const MON = 4;
  const lesson = (id: string, level: AssetInfo["level"], days = ALL_DAYS, durationSec = 600) =>
    asset(id, durationSec, { kind: "lesson", level, days, artist: null });
  const stationIds = Array.from({ length: 4 }, (_, i) => asset(`id${i}`, 10 + i, { kind: "station_id", artist: null }));
  const phrases = Array.from({ length: 4 }, (_, i) => asset(`ph${i}`, 20 + i, { kind: "phrase", artist: null }));
  const mon = dayBit("mon");
  const tue = dayBit("tue");

  /** Chains days like the station does; checks every day (contiguity, strict level, weekday) and returns what aired. */
  const airDays = (lessons: AssetInfo[], days: number, first = MON) => {
    const lookup = mapOf(bed, ...lessons, ...stationIds, ...phrases);
    let rotation: RotationState = {};
    const aired: { day: number; weekday: Weekday; seg: Segment }[] = [];
    for (let d = first; d < first + days; d++) {
      const r = autoProgramDayWithState({ lessons, stationIds, phrases, bed, dayIndex: d, rotation, epochUTCms: EPOCH });
      rotation = r.rotation;
      const weekday = weekdayOf(d, EPOCH);
      const day = buildDay(r.slots, lookup, bed, weekday);
      expect(validateDay(day, lookup, weekday)).toEqual([]);
      expect(day.some((seg) => seg.healed === "level" || seg.healed === "day")).toBe(false);
      for (const seg of day) aired.push({ day: d, weekday, seg });
    }
    return aired;
  };

  it("knows each station day's weekday and reads day masks", () => {
    expect(weekdayOf(0, EPOCH)).toBe("thu");
    expect(weekdayOf(MON, EPOCH)).toBe("mon");
    expect(weekdayOf(MON + 6, EPOCH)).toBe("sun");
    expect(weekdayOf(MON + 7, EPOCH)).toBe("mon");
    expect(daysList(daysFromList(["mon", "fri"]))).toEqual(["mon", "fri"]);
    expect(daysLabel(ALL_DAYS)).toBe("All 7 days");
    expect(daysLabel(mon | dayBit("wed"))).toBe("Mon, Wed");
    expect(daysLabel(0)).toBe("No day"); // taken off its last day in the Studio: never airs
  });

  it("a Monday-only lesson never airs Tuesday to Sunday (3 weeks), and airs every Monday", () => {
    const monOnly = [lesson("mon-a", "beginner", mon), lesson("mon-b", "beginner", mon)];
    const lessons = [...monOnly, ...LEVELS.flatMap((l) => Array.from({ length: 8 }, (_, i) => lesson(`${l}-${i}`, l)))];
    const aired = airDays(lessons, 21);
    const monAirings = aired.filter((a) => a.seg.assetId.startsWith("mon-"));
    expect(monAirings.length).toBeGreaterThan(0);
    expect(monAirings.every((a) => a.weekday === "mon")).toBe(true);
    for (const d of [MON, MON + 7, MON + 14]) expect(monAirings.some((a) => a.day === d)).toBe(true);
  });

  it("each level+day pool plays every lesson once before any repeat in each half, all-7-day lessons included", () => {
    const monPool = Array.from({ length: 12 }, (_, i) => lesson(`monB-${i}`, "beginner", mon, 500 + ((i * 37) % 200)));
    const tuePool = Array.from({ length: 9 }, (_, i) => lesson(`tueB-${i}`, "beginner", tue, 500 + i * 10));
    const everyDay = Array.from({ length: 4 }, (_, i) => lesson(`allB-${i}`, "beginner"));
    const aired = airDays([...monPool, ...tuePool, ...everyDay], 14);
    for (const a of aired) {
      if (a.seg.assetId.startsWith("monB-")) expect(a.weekday).toBe("mon");
      if (a.seg.assetId.startsWith("tueB-")) expect(a.weekday).toBe("tue");
    }
    for (const [weekday, own] of [["mon", monPool], ["tue", tuePool]] as const) {
      const ids = [...own, ...everyDay].map((l) => l.id);
      for (const d of new Set(aired.filter((a) => a.weekday === weekday).map((a) => a.day))) {
        for (const half of [0, 1]) {
          const seq = aired.filter((a) => a.day === d && a.seg.kind === "lesson" && Math.floor(a.seg.startSec / 43_200) === half).map((a) => a.seg.assetId);
          expect([...new Set(seq.slice(0, ids.length))].sort()).toEqual([...ids].sort());
        }
      }
    }
  });

  it("Monday and Tuesday play their own lessons, so they sound different", () => {
    const monPool = Array.from({ length: 6 }, (_, i) => lesson(`monB-${i}`, "beginner", mon));
    const tuePool = Array.from({ length: 6 }, (_, i) => lesson(`tueB-${i}`, "beginner", tue));
    const aired = airDays([...monPool, ...tuePool], 2);
    expect(aired.filter((a) => a.day === MON && a.seg.kind === "lesson").every((a) => a.seg.assetId.startsWith("monB-"))).toBe(true);
    expect(aired.filter((a) => a.day === MON + 1 && a.seg.kind === "lesson").every((a) => a.seg.assetId.startsWith("tueB-"))).toBe(true);
  });

  it('"Every day" lessons still play daily, alongside and after the weekday lessons', () => {
    const lessons = [
      lesson("mon-only", "elementary", mon),
      ...Array.from({ length: 10 }, (_, i) => lesson(`allE-${i}`, "elementary")),
      ...Array.from({ length: 10 }, (_, i) => lesson(`allA-${i}`, "advanced")),
    ];
    const aired = airDays(lessons, 7);
    for (let d = MON; d < MON + 7; d++) {
      expect(aired.some((a) => a.day === d && a.seg.assetId.startsWith("allE-"))).toBe(true);
      expect(aired.some((a) => a.day === d && a.seg.assetId.startsWith("allA-"))).toBe(true);
    }
  });

  it("no lesson for a level on a weekday: only fillers; never another level", () => {
    // Intermediate has only a Monday lesson and no Every day lessons; Beginner has plenty every day.
    const lessons = [lesson("int-mon", "intermediate", mon), ...Array.from({ length: 10 }, (_, i) => lesson(`allB-${i}`, "beginner"))];
    const aired = airDays(lessons, 2);
    const tueIntermediate = aired.filter((a) => a.weekday === "tue" && levelAt(a.seg.startSec) === "intermediate");
    expect(tueIntermediate.some((a) => a.seg.kind === "lesson")).toBe(false);
    expect(tueIntermediate.filter((a) => a.seg.kind === "station_id" || a.seg.kind === "phrase").length).toBeGreaterThan(0);
    // Long silence only when nothing else fits: fillers fill the hour, bed pieces stay short.
    expect(tueIntermediate.filter((a) => a.seg.kind === "bed").every((a) => a.seg.durationSec < 3600)).toBe(true);
    // On Monday the Intermediate hours play its Monday lesson (strict level still checked by validateDay above).
    expect(aired.some((a) => a.weekday === "mon" && a.seg.assetId === "int-mon")).toBe(true);
  });

  it("a weekday-only lesson in a hand-made day airs the station bed on other weekdays (buildDay guard)", () => {
    const monLesson = lesson("mon-l", "beginner", mon, 300);
    const slots = [slot("s1", 0, 300, "mon-l")];
    expect(buildDay(slots, mapOf(monLesson), bed, "mon")[0]).toMatchObject({ assetId: "mon-l", healed: null });
    expect(buildDay(slots, mapOf(monLesson), bed, "tue")[0]).toMatchObject({ kind: "bed", healed: "day" });
    const tueDay = buildDay(slots, mapOf(monLesson), bed);
    expect(validateDay(tueDay, mapOf(monLesson), "tue")).toEqual([expect.objectContaining({ kind: "day" })]);
  });

  it("a day's lessons do not depend on earlier days: any rotation state gives the same day", () => {
    const monPool = Array.from({ length: 40 }, (_, i) => lesson(`monB-${i}`, "beginner", mon));
    const fresh = autoProgramDayWithState({ lessons: monPool, stationIds, phrases, bed, dayIndex: MON + 7, epochUTCms: EPOCH });
    const chained = advanceRotation(MON, MON + 7, {}, { lessons: monPool, stationIds, phrases, bed, epochUTCms: EPOCH });
    const after = autoProgramDayWithState({ lessons: monPool, stationIds, phrases, bed, dayIndex: MON + 7, epochUTCms: EPOCH, rotation: { "lesson:beginner:mon": { cycle: 3, played: ["monB-1"] } } });
    const lessonsOf = (r: { slots: PlannedSlot[] }) => r.slots.filter((s) => s.kind === "lesson").map((s) => s.assetId);
    expect(lessonsOf(after)).toEqual(lessonsOf(fresh));
    expect(Object.keys(chained).some((k) => k.startsWith("lesson:"))).toBe(false);
  });

  it("a lesson taken off its last day (no day) never airs, and removing one day leaves its other days", () => {
    const noDay = lesson("gone", "beginner", 0);
    const monWed = lesson("mon-wed", "beginner", mon | dayBit("wed"));
    const afterRemovingMon = { ...monWed, days: monWed.days! & ~mon }; // what "Remove from Mon" stores
    const lessons = [noDay, afterRemovingMon, ...Array.from({ length: 6 }, (_, i) => lesson(`allB-${i}`, "beginner"))];
    const aired = airDays(lessons, 7);
    expect(aired.some((a) => a.seg.assetId === "gone")).toBe(false);
    const mw = aired.filter((a) => a.seg.assetId === "mon-wed");
    expect(mw.length).toBeGreaterThan(0);
    expect(mw.every((a) => a.weekday === "wed")).toBe(true);
    expect(buildDay([slot("s", 0, 600, "gone")], mapOf(noDay), bed, "mon")[0]).toMatchObject({ kind: "bed", healed: "day" });
    expect(lessonsForDay([noDay], "beginner", "mon")).toEqual({ pool: [], everyDay: [] });
  });

  it("the Studio week view lists each level's pool per day (all-7-day lessons included)", () => {
    const lessons = [lesson("a", "beginner", mon), lesson("b", "beginner"), lesson("c", "advanced", tue), lesson("z", "beginner", mon, 600)];
    lessons[3]!.weight = 0; // weight 0 never airs
    expect(lessonsForDay(lessons, "beginner", "mon")).toEqual({ pool: [lessons[0], lessons[1]], everyDay: [lessons[1]] });
    expect(lessonsForDay(lessons, "advanced", "mon")).toEqual({ pool: [], everyDay: [] });
    expect(lessonsForDay(lessons, "advanced", "tue").pool).toEqual([lessons[2]]);
  });

  it("lessons with no days set (every lesson before weekdays existed) behave exactly as before", () => {
    const old = LEVELS.flatMap((l) => Array.from({ length: 6 }, (_, i) => asset(`${l}-${i}`, 600, { kind: "lesson", level: l, artist: null })));
    const before = autoProgramDayWithState({ lessons: old, stationIds, phrases, bed, dayIndex: MON });
    const after = autoProgramDayWithState({ lessons: old.map((l) => ({ ...l, days: ALL_DAYS })), stationIds, phrases, bed, dayIndex: MON, epochUTCms: EPOCH });
    expect(after.slots).toEqual(before.slots);
  });
});

describe("12-HOUR CYCLE, REPEATED ONCE (permanent invariant, CLAUDE.md §17)", () => {
  // EPOCH is Thursday 1 Jan 2026, so day 4 is a Monday.
  const MON = 4;
  const stationIds = Array.from({ length: 5 }, (_, i) => asset(`id${i}`, 10 + i, { kind: "station_id", artist: null }));
  const phrases = Array.from({ length: 7 }, (_, i) => asset(`ph${i}`, 20 + i, { kind: "phrase", artist: null }));
  const musicBeds = [asset("mb0", 90, { kind: "music_bed", artist: null }), asset("mb1", 120, { kind: "music_bed", artist: null })];
  const room = lessonCapacitySec(stationIds, phrases); // lesson time in one level hour
  /** 15 lessons per level per weekday, ~5 per level hour (the owner's plan), for the whole week. */
  const week = WEEKDAYS.flatMap((w) =>
    LEVELS.flatMap((level) =>
      Array.from({ length: LESSONS_PER_LEVEL_DAY }, (_, i) =>
        asset(`${level}-${w}-${i}`, Math.floor(room / 5) - 20 + (i % 3) * 10, { kind: "lesson", level, days: dayBit(w), artist: null }),
      ),
    ),
  );
  const lookup = mapOf(bed, ...week, ...stationIds, ...phrases, ...musicBeds);
  const lib = { lessons: week, stationIds, phrases, musicBeds, bed, epochUTCms: EPOCH };
  const airDay = (dayIndex: number, extra: Partial<Parameters<typeof autoProgramDayWithState>[0]> = {}) => {
    const r = autoProgramDayWithState({ ...lib, dayIndex, ...extra });
    const weekday = weekdayOf(dayIndex, EPOCH);
    const day = buildDay(r.slots, mapOf(bed, ...(extra.lessons ?? week), ...stationIds, ...phrases, ...musicBeds), bed, weekday);
    return { r, day, weekday };
  };
  const levelSeq = (day: Segment[], level: string, half: 0 | 1) =>
    day.filter((s) => s.kind === "lesson" && s.level === level && Math.floor(s.startSec / 43_200) === half).map((s) => s.assetId);

  it("00:00–11:59: every lesson booked for the weekday+level plays exactly once (all 7 days, all 4 levels)", () => {
    for (let d = MON; d < MON + 7; d++) {
      const { day, weekday } = airDay(d);
      for (const level of LEVELS) {
        const pool = week.filter((l) => l.level === level && l.days === dayBit(weekday)).map((l) => l.id).sort();
        expect([...levelSeq(day, level, 0)].sort()).toEqual(pool);
      }
    }
  });

  it("12:00–23:59: the same cycle once more, in a new shuffled order: each lesson airs exactly twice a day", () => {
    for (let d = MON; d < MON + 7; d++) {
      const { day } = airDay(d);
      for (const level of LEVELS) {
        const first = levelSeq(day, level, 0);
        const second = levelSeq(day, level, 1);
        expect([...second].sort()).toEqual([...first].sort());
        expect(second).not.toEqual(first);
        const counts = new Map<string, number>();
        for (const id of [...first, ...second]) counts.set(id, (counts.get(id) ?? 0) + 1);
        expect([...counts.values()].every((n) => n === 2)).toBe(true);
      }
    }
  });

  it("strict level and strict weekday: never another level's or another weekday's lesson", () => {
    for (let d = MON; d < MON + 14; d++) {
      const { day, weekday } = airDay(d);
      expect(validateDay(day, lookup, weekday)).toEqual([]);
      expect(day.some((s) => s.healed !== null)).toBe(false);
      for (const s of day) {
        if (s.kind !== "lesson") continue;
        expect(s.level).toBe(levelAt(s.startSec));
        expect(s.assetId).toContain(`-${weekday}-`);
      }
    }
  });

  it("is deterministic for every listener: same day → same order, whatever the rotation or library order", () => {
    const a = airDay(MON).r.slots;
    const b = autoProgramDayWithState({ ...lib, lessons: [...week].reverse(), dayIndex: MON }).slots;
    const c = autoProgramDayWithState({ ...lib, dayIndex: MON, rotation: { "lesson:beginner:mon:d4": { cycle: 2, played: ["beginner-mon-0"] } } }).slots;
    const lessonIds = (x: PlannedSlot[]) => x.filter((s) => s.kind === "lesson").map((s) => s.assetId);
    expect(lessonIds(b)).toEqual(lessonIds(a));
    expect(lessonIds(c)).toEqual(lessonIds(a));
    expect(airDay(MON).r.slots).toEqual(a);
    // Next Monday plays the same lessons in a different order.
    expect(levelSeq(airDay(MON + 7).day, "beginner", 0)).not.toEqual(levelSeq(airDay(MON).day, "beginner", 0));
  });

  it("station IDs, Phrases of the Hour and music beds fill between lessons and never repeat early", () => {
    let rotation: RotationState = {};
    const seq: Record<string, string[]> = { station_id: [], phrase: [], music_bed: [] };
    for (let d = MON; d < MON + 3; d++) {
      const r = autoProgramDayWithState({ ...lib, dayIndex: d, rotation });
      rotation = r.rotation;
      for (const s of r.slots) if (s.kind in seq && s.assetId) seq[s.kind]!.push(s.assetId);
    }
    for (const [kind, pool] of [["station_id", stationIds], ["phrase", phrases], ["music_bed", musicBeds]] as const) {
      const ids = pool.map((a) => a.id).sort();
      const list = seq[kind]!;
      expect(list.length).toBeGreaterThan(ids.length);
      for (let i = 0; i + ids.length <= list.length; i += ids.length) expect([...list.slice(i, i + ids.length)].sort()).toEqual(ids);
    }
  });

  it("too few lessons: they repeat only after all of them aired, and halfDayFit flags it red", () => {
    const few = LEVELS.flatMap((level) => Array.from({ length: 5 }, (_, i) => asset(`few-${level}-${i}`, 600, { kind: "lesson", level, days: dayBit("mon"), artist: null })));
    const { day } = airDay(MON, { lessons: few });
    for (const level of LEVELS) {
      for (const half of [0, 1] as const) {
        const seq = levelSeq(day, level, half);
        expect(seq.length).toBeGreaterThan(5);
        for (let i = 0; i + 5 <= seq.length; i += 5) expect(new Set(seq.slice(i, i + 5)).size).toBe(5);
      }
    }
    expect(halfDayFit(few.filter((l) => l.level === "beginner").map((l) => l.durationSec), room).short).toBe(true);
    const full = week.filter((l) => l.level === "beginner" && l.days === dayBit("mon")).map((l) => l.durationSec);
    expect(halfDayFit(full, room).short).toBe(true === full.reduce((a, b) => a + b, 0) < 3 * room);
    expect(halfDayFit(Array(15).fill(room / 5), room)).toEqual({ haveSec: room * 3, needSec: room * 3, short: false });
  });

  it("more lessons than 3 hours hold: the first cycle runs past noon, so none repeats before all aired", () => {
    const many = Array.from({ length: 25 }, (_, i) => asset(`many-${i}`, 600, { kind: "lesson", level: "advanced", days: dayBit("mon"), artist: null }));
    const { day } = airDay(MON, { lessons: many });
    const seq = day.filter((s) => s.kind === "lesson").map((s) => s.assetId);
    const firstRepeat = seq.findIndex((id, i) => seq.indexOf(id) < i);
    expect(firstRepeat === -1 || firstRepeat >= 25).toBe(true);
  });

  it("re-planning from 14:00 keeps the morning and still plays each lesson exactly twice", () => {
    const start = airDay(MON).r;
    const re = autoProgramDayWithState({ ...lib, dayIndex: MON, keep: start.slots, fromSec: 14 * 3600 });
    expect(re.slots.filter((s) => s.startSec < 14 * 3600)).toEqual(start.slots.filter((s) => s.startSec < 14 * 3600));
    const day = buildDay(re.slots, lookup, bed, "mon");
    for (const level of LEVELS) {
      const all = [...levelSeq(day, level, 0), ...levelSeq(day, level, 1)];
      const counts = new Map<string, number>();
      for (const id of all) counts.set(id, (counts.get(id) ?? 0) + 1);
      expect(counts.size).toBe(LESSONS_PER_LEVEL_DAY);
      expect([...counts.values()].every((n) => n === 2)).toBe(true);
    }
  });
});
