import { describe, expect, it } from "vitest";
import raw from "../data/backup/library.json";
import { backupSlots, createBackupStation, type BackupLibrary } from "./backup-station";
import { backupTranscriptOf } from "./backup-transcripts";
import { DAY_SEC, LEVELS, dayFits, levelAt, validateDay, weekdayOf } from "./scheduler";
import { songOfTitle, specialOfDay, specialOfTitle, storyOfTitle } from "./specials";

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
      expect(Math.max(...day.segments.filter((s) => s.kind === "bed").map((s) => s.durationSec), 0)).toBeLessThan(120);
    }
  }, 60_000);

  it("holds quotes for Weeks 1 to 3, 8 per level, never songs", () => {
    for (const w of [1, 2, 3]) for (const l of LEVELS) expect(library.assets.filter((a) => a.kind === "quote" && a.week === w && a.level === l)).toHaveLength(8);
    expect(library.assets.some((a) => a.kind === "music_bed" || songOfTitle(a.title) !== null)).toBe(false);
    const christmas = createBackupStation(library, EPOCH)(358)!;
    for (let h = 0; h < 24; h++) expect(christmas.segments.some((s) => s.kind === "quote" && Math.floor(s.startSec / 3600) === h)).toBe(true);
  }, 60_000);

  it("no lesson repeats before every lesson of its level has aired that day, on any day (owner rule, 24 Dec 2026)", () => {
    const station = createBackupStation(library, EPOCH);
    for (let d = 357; d <= 374; d++) {
      // The copy in git holds no New Year audio (each deploy renews the live copy, §26.4): the normal week then plays (§22.5).
      const today = specialOfDay(d, EPOCH);
      const special = today && library.assets.some((a) => a.kind === "lesson" && specialOfTitle(a.title)?.id === today.id) ? today : null;
      const week = d < 361 ? 1 : d < 368 ? 2 : 3;
      for (const l of LEVELS) {
        const pool = library.assets.filter((a) => a.kind === "lesson" && a.level === l && (special ? specialOfTitle(a.title)?.id === special.id : specialOfTitle(a.title) === null && a.week === week && dayFits(a, weekdayOf(d, EPOCH))));
        const plays = new Map(pool.map((a) => [a.id, 0]));
        expect(pool.length).toBeGreaterThanOrEqual(15);
        for (const s of station(d)!.segments) {
          if (s.kind !== "lesson" || !plays.has(s.assetId)) continue;
          // On 24 December the first four lessons repeated before noon, before the other eleven were uploaded.
          if (d > 357 || s.startSec >= 12 * 3600) expect(plays.get(s.assetId), `day ${d} ${s.title}`).toBe(Math.min(...plays.values()));
          plays.set(s.assetId, plays.get(s.assetId)! + 1);
        }
        expect(Math.min(...plays.values()), `day ${d} ${l}`).toBeGreaterThan(0);
        expect(Math.max(...plays.values()), `day ${d} ${l}`).toBeLessThanOrEqual(2);
      }
    }
  }, 60_000);

  it("on 25 December the same carol almost never comes back within two hours at another level", () => {
    const station = createBackupStation(library, EPOCH);
    const heard = new Map<string, number>();
    let soon = 0;
    for (const s of station(358)!.segments) {
      if (s.kind !== "lesson") continue;
      const carol = storyOfTitle(s.title);
      if (s.startSec - (heard.get(carol) ?? -Infinity) < 2 * 3600) soon++;
      heard.set(carol, s.startSec);
    }
    expect(soon).toBeLessThanOrEqual(2);
  }, 60_000);

  it("becomes slots of the database's own assets when the database is back, so what aired still counts", () => {
    const day = createBackupStation(library, EPOCH)(359)!;
    const ids = new Map(library.assets.map((a) => [a.url, `db-${a.id}`]));
    const slots = backupSlots(day, ids);
    expect(slots.filter((s) => s.kind === "lesson").map((s) => s.assetId)).toEqual(day.segments.filter((s) => s.kind === "lesson").map((s) => `db-${s.assetId}`));
    expect(slots.some((s) => s.kind === "bed")).toBe(false);
  }, 60_000);

  it("keeps every lesson's scrolling transcript, with Portuguese and exact times", () => {
    const lessons = library.assets.filter((a) => a.kind === "lesson");
    expect(lessons.filter((a) => !a.transcript)).toEqual([]);
    for (const a of lessons.filter((_, i) => i % 97 === 0)) {
      const t = backupTranscriptOf(a);
      expect(t?.version, a.title).toBe(a.transcript);
      expect(t!.estimatedLines).toBe(0);
      expect(t!.lines.every((l) => l.en && l.pt && l.endSec <= a.durationSec + 0.5)).toBe(true);
    }
    const day = createBackupStation(library, EPOCH)(358)!;
    for (const s of day.segments) if (s.kind === "lesson") expect(day.transcripts[s.assetId]).toBeTruthy();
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
