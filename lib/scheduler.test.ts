import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  DAY_SEC,
  RotationPool,
  assertContiguous,
  audioOffsetSec,
  autoProgramDay,
  buildDay,
  canSeek,
  dayClock,
  dayStartUTCms,
  findSegmentIndex,
  formatClock,
  formatLocalTime,
  levelAt,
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

const bed: AssetInfo = { id: "bed", kind: "bed", title: "Station bed", artist: null, durationSec: 60, weight: 0 };
const asset = (id: string, durationSec: number, extra: Partial<AssetInfo> = {}): AssetInfo => ({
  id,
  kind: "music",
  title: id,
  artist: `artist-${id}`,
  durationSec,
  weight: 1,
  ...extra,
});
const slot = (id: string, startSec: number, durationSec: number, assetId: string | null = id, kind: PlannedSlot["kind"] = "music"): PlannedSlot => ({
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
  const items = Array.from({ length: 10 }, (_, i) => asset(`j${i}`, 5 + i, { kind: "jingle" }));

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

describe("autoProgramDay", () => {
  // ~33 h of music from 120 artists, plus 12 jingles, 12 ads and 12 news items.
  const music = Array.from({ length: 600 }, (_, i) =>
    asset(`t${i}`, 150 + ((i * 37) % 150), { artist: `artist-${i % 120}` }),
  );
  const jingles = Array.from({ length: 12 }, (_, i) => asset(`j${i}`, 6 + i, { kind: "jingle", artist: null }));
  const ads = Array.from({ length: 12 }, (_, i) => asset(`ad${i}`, 30 + i * 5, { kind: "ad", artist: null }));
  const news = Array.from({ length: 12 }, (_, i) => asset(`n${i}`, 120 + i * 10, { kind: "news", artist: null }));
  const all = mapOf(bed, ...music, ...jingles, ...ads, ...news);
  const program = (dayIndex: number, lib = music) =>
    buildDay(autoProgramDay({ dayIndex, music: lib, jingles, ads, news, bed }), all, bed);

  it("is deterministic per day and differs between days", () => {
    const ids = (d: Segment[]) => d.map((s) => s.assetId).join();
    expect(ids(program(10))).toBe(ids(program(10)));
    expect(ids(program(10))).not.toBe(ids(program(11)));
  });

  it("never leaves a gap, shift or trim for the healer to fix", () => {
    const day = program(3);
    assertContiguous(day);
    expect(day.filter((s) => s.healed !== null)).toEqual([]);
  });

  it("puts news on every hour and ads at :15 and :45", () => {
    const day = program(4);
    for (let h = 0; h < 24; h++) {
      expect(day.find((s) => s.startSec === h * 3600)?.kind).toBe("news");
      expect(day.find((s) => s.startSec === h * 3600 + 900)?.kind).toBe("ad");
      expect(day.find((s) => s.startSec === h * 3600 + 2700)?.kind).toBe("ad");
    }
  });

  it("plays a jingle after at most 4 tracks in a row", () => {
    let run = 0;
    for (const s of program(5)) {
      run = s.kind === "music" ? run + 1 : 0;
      expect(run).toBeLessThanOrEqual(4);
    }
  });

  it("keeps the same artist 60 minutes apart and repeats no track", () => {
    const day = program(6);
    expect(validateDay(day)).toEqual([]);
    const tracks = day.filter((s) => s.kind === "music").map((s) => s.assetId);
    expect(new Set(tracks).size).toBe(tracks.length);
  });

  it("deprioritises low-weight tracks while enough others are available", () => {
    const lib = music.map((t, i) => (i % 2 === 0 ? { ...t, weight: 0.2 } : t)).concat(
      Array.from({ length: 400 }, (_, i) => asset(`x${i}`, 200, { artist: `extra-${i % 100}` })),
    );
    const low = new Set(lib.filter((t) => t.weight < 0.5).map((t) => t.id));
    const lookup = mapOf(bed, ...lib, ...jingles, ...ads, ...news);
    const day = buildDay(autoProgramDay({ dayIndex: 8, music: lib, jingles, ads, news, bed }), lookup, bed);
    expect(day.filter((s) => low.has(s.assetId))).toEqual([]);
  });

  it("never auto-programs weight 0", () => {
    const lib = music.map((t) => ({ ...t, weight: 0 }));
    const day = program(9, lib);
    expect(day.some((s) => s.kind === "music")).toBe(false);
    assertContiguous(day);
  });

  it("relaxes the rules but still fills the day with a tiny library", () => {
    const tiny = [asset("a", 200, { artist: "solo" }), asset("b", 210, { artist: "solo" })];
    const lookup = mapOf(bed, ...tiny, ...jingles, ...ads, ...news);
    const day = buildDay(autoProgramDay({ dayIndex: 1, music: tiny, jingles, ads, news, bed }), lookup, bed);
    assertContiguous(day);
    expect(day.filter((s) => s.kind === "music").length).toBeGreaterThan(100);
    expect(day.filter((s) => s.healed === "gap")).toEqual([]);
  });

  it("works with no jingles, ads or news at all", () => {
    const slots = autoProgramDay({ dayIndex: 2, music, jingles: [], ads: [], news: [], bed });
    const day = buildDay(slots, all, bed);
    assertContiguous(day);
    expect(day.filter((s) => s.healed !== null)).toEqual([]);
  });
});

describe("validateDay", () => {
  it("reports artist spacing violations", () => {
    const day = buildDay(
      [slot("a", 0, 200), slot("b", 200, 200)],
      mapOf(asset("a", 200, { artist: "Same" }), asset("b", 200, { artist: "same " })),
      bed,
    );
    expect(validateDay(day)).toMatchObject([{ kind: "artist-spacing", atSec: 200 }]);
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
