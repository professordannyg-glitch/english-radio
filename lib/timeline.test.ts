import { describe, expect, it } from "vitest";
import { DAY_SEC, type PlannedSlot } from "@/lib/scheduler";
import {
  findGaps,
  findOverlaps,
  moveSlot,
  placeAsset,
  removeSlot,
  sanitizeSlots,
  findLevelErrors,
  snapSec,
  totalGapSec,
  type KnownAsset,
} from "@/lib/timeline";

const s = (id: string, startSec: number, durationSec: number): PlannedSlot => ({
  id,
  kind: "lesson",
  assetId: id,
  startSec,
  durationSec,
});

describe("timeline helpers", () => {
  it("snaps to 5 seconds inside the day", () => {
    expect(snapSec(62.4)).toBe(60);
    expect(snapSec(62.5)).toBe(65);
    expect(snapSec(-20)).toBe(0);
    expect(snapSec(DAY_SEC + 100)).toBe(DAY_SEC - 5);
  });

  it("places an asset snapped, sorted and trimmed at midnight", () => {
    const placed = placeAsset([s("b", 600, 100)], { id: "a", kind: "station_id", durationSec: 30 }, 301, "new");
    expect(placed.map((x) => [x.id, x.startSec, x.kind])).toEqual([
      ["new", 300, "station_id"],
      ["b", 600, "lesson"],
    ]);
    const late = placeAsset([], { id: "a", kind: "lesson", durationSec: 300 }, DAY_SEC - 60, "x");
    expect(late[0]!.durationSec).toBe(60);
  });

  it("moves and removes slots", () => {
    const slots = [s("a", 100, 100), s("b", 300, 100)];
    expect(moveSlot(slots, "b", 52).map((x) => x.id)).toEqual(["b", "a"]);
    expect(moveSlot(slots, "b", 52)[0]!.startSec).toBe(50);
    expect(removeSlot(slots, "a").map((x) => x.id)).toEqual(["b"]);
  });

  it("finds gaps, including an empty day", () => {
    expect(findGaps([])).toEqual([{ startSec: 0, endSec: DAY_SEC }]);
    const gaps = findGaps([s("a", 100, 100), s("b", 150, 100), s("c", 400, DAY_SEC - 400)]);
    expect(gaps).toEqual([
      { startSec: 0, endSec: 100 },
      { startSec: 250, endSec: 400 },
    ]);
    expect(totalGapSec(gaps)).toBe(250);
    expect(findGaps([s("a", 0, DAY_SEC)])).toEqual([]);
  });

  it("flags overlaps", () => {
    expect([...findOverlaps([s("a", 0, 100), s("b", 50, 100), s("c", 150, 10)])]).toEqual(["b"]);
  });
});

describe("sanitizeSlots", () => {
  const assets = new Map<string, KnownAsset>([
    ["song", { kind: "lesson", durationSec: 200, level: "beginner" }],
    ["adv", { kind: "lesson", durationSec: 200, level: "advanced" }],
    ["bed", { kind: "bed", durationSec: 60, level: null }],
  ]);

  it("refuses to save a lesson in an hour of another level (strict level matching)", () => {
    const r = sanitizeSlots([{ id: "x", kind: "lesson", assetId: "adv", startSec: 10, durationSec: 200 }], assets);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Advanced audio in a Beginner hour/);
    expect(findLevelErrors([{ id: "x", kind: "lesson", assetId: "adv", startSec: 10, durationSec: 200 }], assets)).toEqual(new Set(["x"]));
    expect(findLevelErrors([{ id: "y", kind: "lesson", assetId: "adv", startSec: 3 * 3600, durationSec: 200 }], assets).size).toBe(0);
  });

  it("takes kind and length from the database, not the client", () => {
    const r = sanitizeSlots([{ id: "x", kind: "promo", assetId: "song", startSec: 10, durationSec: 5 }], assets);
    expect(r).toEqual({ ok: true, slots: [{ id: "x", kind: "lesson", assetId: "song", startSec: 10, durationSec: 200 }] });
  });

  it("keeps the client length for looping beds, trimmed at midnight", () => {
    const r = sanitizeSlots([{ id: "b", kind: "bed", assetId: "bed", startSec: DAY_SEC - 100, durationSec: 500 }], assets);
    expect(r.ok && r.slots[0]!.durationSec).toBe(100);
  });

  it("keeps missing-audio slots as null so they air the bed", () => {
    const r = sanitizeSlots([{ id: "m", kind: "lesson", assetId: null, startSec: 0, durationSec: 120 }], assets);
    expect(r.ok && r.slots[0]).toMatchObject({ assetId: null, kind: "lesson", durationSec: 120 });
  });

  it("rejects bad input", () => {
    expect(sanitizeSlots("nope", assets).ok).toBe(false);
    expect(sanitizeSlots([{ assetId: "song", startSec: -1 }], assets).ok).toBe(false);
    expect(sanitizeSlots([{ assetId: "song", startSec: DAY_SEC }], assets).ok).toBe(false);
    expect(sanitizeSlots([{ assetId: "gone", startSec: 0, durationSec: 10 }], assets).ok).toBe(false);
    expect(sanitizeSlots([{ assetId: null, startSec: 0, durationSec: 0 }], assets).ok).toBe(false);
    expect(sanitizeSlots(Array.from({ length: 5001 }, () => ({})), assets).ok).toBe(false);
  });
});
