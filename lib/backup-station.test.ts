import { describe, expect, it } from "vitest";
import raw from "../data/backup/library.json";
import { createBackupStation, type BackupLibrary } from "./backup-station";
import { DAY_SEC, LEVELS, levelAt, validateDay, weekdayOf } from "./scheduler";
import { specialOfDay } from "./specials";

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
  });

  it("is the same on every server, whichever day is asked first", () => {
    const a = createBackupStation(library, EPOCH);
    const b = createBackupStation(library, EPOCH);
    b(358);
    for (const d of days) expect(b(d)).toEqual(a(d));
  });

  it("has nothing for days before it starts", () => {
    expect(createBackupStation(library, EPOCH)(library.firstDay - 1)).toBeNull();
  });
});
