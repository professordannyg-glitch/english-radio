import { describe, expect, it } from "vitest";
import raw from "../data/backup/library.json";
import { createBackupStation, type BackupLibrary } from "./backup-station";
import { DAY_SEC, LEVELS, levelAt, validateDay, weekdayOf } from "./scheduler";
import { songOfTitle, specialOfDay, specialOfTitle } from "./specials";

const EPOCH = Date.UTC(2026, 0, 1, 3); // midnight of 1 Jan 2026 in America/Sao_Paulo
const library = raw as unknown as BackupLibrary;
const days = [357, 358];

describe("THE STATION WITHOUT ITS DATABASE", () => {
  it("fills 24 and 25 December with the special's own lessons, strict levels and no holes", () => {
    const station = createBackupStation(library, EPOCH);
    const byId = new Map(library.assets.map((a) => [a.id, a]));
    for (const d of days) {
      const day = station(d)!;
      const special = specialOfDay(d, EPOCH);
      expect(special).not.toBeNull();
      expect(day.special?.id).toBe(special!.id);
      expect(day.segments[0]!.startSec).toBe(0);
      expect(day.segments.at(-1)!.endSec).toBe(DAY_SEC);
      expect(validateDay(day.segments, byId, weekdayOf(d, EPOCH), day.weeks, special)).toEqual([]);
      for (const s of day.segments) if (s.kind !== "time") expect(day.audio[s.assetId]?.url).toMatch(/^https:\/\//);
      expect(day.segments.some((s) => s.kind === "music_bed")).toBe(false);
      if (d === 358) for (const l of LEVELS) expect(new Set(day.segments.filter((s) => s.kind === "lesson" && levelAt(s.startSec) === l).map((s) => s.title)).size).toBe(15);
    }
  }, 60_000);

  it("26 December returns to Week 1, Week 2 starts on Monday 28 December, Week 3 on 4 January", () => {
    const station = createBackupStation(library, EPOCH);
    const byId = new Map(library.assets.map((a) => [a.id, a]));
    for (let d = 359; d <= 374; d++) {
      const day = station(d)!;
      expect(day.special).toBeNull();
      expect(day.weeks).toEqual([{ fromSec: 0, week: d < 361 ? 1 : d < 368 ? 2 : 3 }]);
      expect(validateDay(day.segments, byId, weekdayOf(d, EPOCH), day.weeks, null)).toEqual([]);
      expect(day.segments.some((s) => specialOfTitle(s.title) !== null)).toBe(false);
      for (const s of day.segments) if (s.kind !== "time") expect(day.audio[s.assetId]?.url).toMatch(/^https:\/\//);
      // Every level has at least 15 lessons a day, and silence stays short.
      for (const l of LEVELS) expect(new Set(day.segments.filter((s) => s.kind === "lesson" && levelAt(s.startSec) === l).map((s) => s.title)).size).toBeGreaterThanOrEqual(15);
      expect(Math.max(...day.segments.filter((s) => s.kind === "bed").map((s) => s.durationSec), 0)).toBeLessThan(40);
    }
  }, 60_000);

  it("holds quotes for Weeks 1 to 3, 8 per level, never songs", () => {
    for (const w of [1, 2, 3]) for (const l of LEVELS) expect(library.assets.filter((a) => a.kind === "quote" && a.week === w && a.level === l)).toHaveLength(8);
    expect(library.assets.some((a) => a.kind === "music_bed" || songOfTitle(a.title) !== null)).toBe(false);
    const christmas = createBackupStation(library, EPOCH)(358)!;
    for (let h = 0; h < 24; h++) expect(christmas.segments.some((s) => s.kind === "quote" && Math.floor(s.startSec / 3600) === h)).toBe(true);
  }, 60_000);

  it("is the same on every server, whichever day is asked first", () => {
    const a = createBackupStation(library, EPOCH);
    const b = createBackupStation(library, EPOCH);
    b(358);
    for (const d of days) expect(b(d)).toEqual(a(d));
  }, 60_000);

  it("has nothing for days before it starts", () => {
    expect(createBackupStation(library, EPOCH)(library.firstDay - 1)).toBeNull();
  });
});
