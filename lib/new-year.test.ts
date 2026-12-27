// NEW YEAR SPECIAL, 31 December 2026 and 1 January 2027 (CLAUDE.md §27). Real file names and lengths.
import { describe, expect, it } from "vitest";
import lengths from "@/lib/fixtures/new-year-lengths.json";
import { importFileErrors, importedTranscript, matchLessons, syncProven } from "@/lib/transcript-import";
import { readImportFiles } from "@/lib/transcript-store";
import { filedAs, nameMismatch } from "@/lib/library";
import { quoteTitle } from "@/lib/quotes";
import {
  ALL_DAYS, LEVELS, TIME_CHECK_SEC, WEEKS, auditRepeats, buildDay, dayBit, dayClock, levelAt, validateDay, weekdayOf,
  type AssetInfo, type DayWeeks, type Level, type SegmentKind,
} from "@/lib/scheduler";
import { specialOfDay, specialOfTitle } from "@/lib/specials";
import { programDay, weekReadiness } from "@/lib/weeks";

const EPOCH = Date.UTC(2026, 0, 1, 3);
const EVE = 364;
const DAY = 365;
const WEEK_2: DayWeeks = [{ fromSec: 0, week: 2 }];

const make = (id: string, kind: SegmentKind, title: string, durationSec: number, extra: Partial<AssetInfo> = {}): AssetInfo => ({
  id, kind, title, artist: null, durationSec, weight: 1, level: null, days: ALL_DAYS, week: 2, ...extra,
});
const bed = make("bed", "bed", "Station bed", 30, { weight: 0, week: null });
const levelIn = (name: string) => LEVELS.find((l) => name.toLowerCase().includes(`-${l}-`)) as Level;
const NEW_YEAR: AssetInfo[] = Object.entries(lengths).map(([file, sec]) => {
  const kind: SegmentKind = file.startsWith("Station") ? "station_id" : file.startsWith("Phrase") ? "phrase" : file.startsWith("Quote") ? "quote" : "lesson";
  const days = dayBit(/DEC31|NewYearsEve/.test(file) ? "thu" : "fri");
  // Titles as the files' own tags give them: spaces instead of dashes.
  return make(file, kind, file.replace(/\.mp3$/, "").replace(/-/g, " "), sec, { days, level: kind === "lesson" || kind === "quote" ? levelIn(file) : null });
});
const NORMAL: AssetInfo[] = [
  ...LEVELS.flatMap((level) => Array.from({ length: 16 }, (_, i) => make(`${level}-${i}`, "lesson", `${level}-lesson-${i}`, 690 + i * 5, { level }))),
  ...LEVELS.flatMap((level) => Array.from({ length: 8 }, (_, i) => make(`q-${level}-${i}`, "quote", `Quote ${i} — Author`, 90 + i, { level }))),
  ...Array.from({ length: 6 }, (_, i) => make(`id-${i}`, "station_id", `Station-ID-${i}`, 20 + i)),
  ...Array.from({ length: 6 }, (_, i) => make(`ph-${i}`, "phrase", `Phrase-${i}`, 28 + i)),
];
const ALL = [...NEW_YEAR, ...NORMAL];
const program = (dayIndex: number, assets: AssetInfo[], extra: object = {}) => {
  const of = (k: SegmentKind) => assets.filter((a) => a.kind === k);
  return programDay({ dayIndex, epochUTCms: EPOCH, timeCheck: true, lessons: of("lesson"), stationIds: of("station_id"), phrases: of("phrase"), quotes: of("quote"), bed, ...extra }, WEEK_2);
};
const byId = new Map([...ALL, bed].map((a) => [a.id, a]));
const build = (d: number, slots: Parameters<typeof buildDay>[0]) => buildDay(slots, byId, bed, weekdayOf(d, EPOCH), WEEK_2, specialOfDay(d, EPOCH));
const eve = program(EVE, ALL);
const day = program(DAY, ALL, { rotation: eve.rotation });

describe("NEW YEAR SPECIAL", () => {
  it("is on from 31 December 00:00 until 2 January 00:00, station time", () => {
    const at = (iso: string) => specialOfDay(dayClock(Date.parse(iso), EPOCH).dayIndex, EPOCH)?.id ?? null;
    expect(at("2026-12-30T23:59:59-03:00")).toBeNull();
    expect(at("2026-12-31T00:00:00-03:00")).toBe("new-years-eve");
    expect(at("2027-01-01T00:00:00-03:00")).toBe("new-years-day");
    expect(at("2027-01-01T23:59:59-03:00")).toBe("new-years-day");
    expect(at("2027-01-02T00:00:00-03:00")).toBeNull();
    expect(at("2027-12-31T12:00:00-03:00")).toBeNull();
  });

  it("has 15 lessons and more than 180 minutes per level on both days", () => {
    for (const id of ["new-years-eve", "new-years-day"]) for (const level of LEVELS) {
      const own = NEW_YEAR.filter((a) => a.kind === "lesson" && a.level === level && specialOfTitle(a.title)?.id === id);
      expect(own).toHaveLength(15);
      expect(own.reduce((n, a) => n + a.durationSec, 0)).toBeGreaterThan(180 * 60);
    }
  });

  it.each([[EVE, "new-years-eve", eve.slots], [DAY, "new-years-day", day.slots]] as const)("day %i plays only %s audio, in its own level's hours, and no lesson repeats early", (d, id, slots) => {
    const built = build(d, slots);
    expect(validateDay(built, byId, weekdayOf(d, EPOCH), WEEK_2, specialOfDay(d, EPOCH)).filter((v) => v.kind !== "back-to-back")).toEqual([]);
    for (const s of built) if (s.kind !== "time" && s.kind !== "bed") expect(specialOfTitle(s.title)?.id, s.title).toBe(id);
    for (const r of auditRepeats(slots)) {
      expect(r, r.level).toMatchObject({ lessons: 15, early: 0 });
      expect(r.closestSec ?? Infinity).toBeGreaterThan(7 * 3600);
    }
    for (let h = 0; h < 24; h++) {
      const hour = built.filter((s) => s.startSec >= h * 3600 && s.startSec < (h + 1) * 3600);
      const lessons = hour.filter((s) => s.kind === "lesson");
      expect(lessons.length, `${h}:00`).toBeGreaterThanOrEqual(3);
      for (const s of lessons) expect(s.level).toBe(levelAt(h * 3600));
      expect(hour.some((s) => s.kind === "quote"), `quote at ${h}`).toBe(true);
      const times = hour.filter((s) => s.kind === "time");
      expect(times).toHaveLength(2);
      expect(times[0]!.startSec).toBe(h * 3600);
      expect(times[1]!.startSec).toBeGreaterThanOrEqual(h * 3600 + 1800);
      for (const s of times) expect(s.durationSec).toBe(TIME_CHECK_SEC);
      // Never cut.
      for (const s of hour) if (s.kind !== "time" && s.kind !== "bed") expect(s.durationSec).toBeCloseTo(byId.get(s.assetId)!.durationSec, 2);
    }
    for (const s of built.filter((x) => x.kind === "bed")) expect(s.durationSec).toBeLessThan(130); // shared out as pauses (§28)
  });

  it("planning again at any hour never starts the rotation over", () => {
    for (let h = 1; h < 24; h++) {
      const { slots } = program(EVE, ALL, { keep: eve.slots, fromSec: h * 3600 });
      expect(slots.filter((s) => s.startSec < h * 3600)).toEqual(eve.slots.filter((s) => s.startSec < h * 3600));
      for (const r of auditRepeats(slots)) expect(r, `${h} ${r.level}`).toMatchObject({ lessons: 15, early: 0 });
    }
    const half = program(EVE, ALL, { keep: eve.slots.filter((s) => s.startSec < 3600), fromSec: 3600 + 1800 }).slots;
    expect(validateDay(build(EVE, half), byId, "thu", WEEK_2, specialOfDay(EVE, EPOCH)).filter((v) => v.kind !== "back-to-back")).toEqual([]);
  });

  it("changes nothing on other days: 27 to 30 December and 2 January play the normal Week's lessons", () => {
    const before = program(EVE - 1, ALL);
    expect(before).toEqual(program(EVE - 1, NORMAL));
    const e = program(EVE, ALL, { rotation: before.rotation });
    const n = program(DAY, ALL, { rotation: e.rotation });
    // Fillers look at the day before (§28), so they may differ; the lessons and their order don't.
    const lessonsOf = (r: { slots: { kind: string; assetId: string | null }[] }) => r.slots.filter((s) => s.kind === "lesson").map((s) => s.assetId);
    expect(lessonsOf(program(DAY + 1, ALL, { rotation: n.rotation }))).toEqual(lessonsOf(program(DAY + 1, NORMAL, { rotation: before.rotation })));
    for (const d of [EVE - 7, EVE - 1, DAY + 1, EVE + 7]) expect(program(d, ALL).slots.some((s) => s.assetId && s.assetId in lengths)).toBe(false);
    const facts = new Map(ALL.map((a) => [a.id, { portuguese: true, proven: true }]));
    for (const w of WEEKS) expect(weekReadiness(w, ALL, facts)).toEqual(weekReadiness(w, NORMAL, facts));
  });

  it("files quotes as quotes and shows only title and author", () => {
    for (const a of NEW_YEAR.filter((x) => x.kind === "quote")) {
      expect(filedAs("quote", null, [a.id, a.title])).toEqual({ kind: "quote", level: a.level });
      expect(quoteTitle(a.title), a.title).toMatch(/^[A-Z][^—-]+ — [A-Z][^—-]+$/);
      expect(quoteTitle(a.title)).not.toMatch(/new year|quote|music bed/i);
    }
    expect(quoteTitle("Quote NewYear NewYearsEve Intermediate What Lies Within Ralph Waldo Emerson")).toBe("What Lies Within — Ralph Waldo Emerson");
    expect(nameMismatch("NewYear-DEC31-Advanced-Texas-X.mp3", "lesson", "beginner")).toContain("Advanced");
    expect(nameMismatch("NewYear-JAN1-Beginner-Texas-X.mp3", "lesson", "beginner")).toBeNull();
  });
});

describe("NEW YEAR transcripts", () => {
  const files = readImportFiles().filter((f) => f.file.special?.startsWith("new-years"));
  const library = Object.entries(lengths).filter(([f]) => f.startsWith("NewYear")).map(([f, durationSec]) => ({
    id: f, title: f.replace(/\.mp3$/, ""), kind: "lesson" as const, level: levelIn(f), days: ALL_DAYS, week: 3, durationSec,
  }));

  it("has whole days only: four levels of 15 lessons each, December 31 first", () => {
    const days = [...new Set(files.map((f) => f.file.special))];
    expect(days).toContain("new-years-eve");
    expect(files.map((f) => f.name).sort()).toEqual(days.flatMap((d) => LEVELS.map((l) => `${d}-${l}.json`)).sort());
    for (const { name, file } of files) {
      expect(importFileErrors(file), name).toEqual([]);
      expect(name).toBe(`${file.special}-${file.level}.json`);
      expect(file.weekday).toBe(file.special === "new-years-eve" ? "thu" : "fri");
      expect(new Set(file.lessons.map((l) => l.pdfTitle)).size).toBe(15);
    }
  });

  it("matches every script to one lesson with exactly the same title, level and day", () => {
    const used = new Set<string>();
    for (const { file } of files) for (const r of matchLessons(file, library)) {
      if (r.status !== "matched") throw new Error(`${r.lesson.pdfTitle}: ${r.status}`);
      expect(r.method).toBe("exact");
      expect(r.asset.title).toBe(r.lesson.audio!.replace(/\.mp3$/, ""));
      expect(r.asset.level).toBe(file.level);
      expect(specialOfTitle(r.asset.title)?.id).toBe(file.special);
      used.add(r.asset.id);
    }
    expect(used.size).toBe(files.length * 15);
  });

  it("every line has Portuguese and an exact, increasing start proven on its own audio", () => {
    for (const { file } of files) for (const l of file.lessons) {
      expect(syncProven(l, l.syncProof!.sha256), l.pdfTitle).toBe(true);
      expect(syncProven(l, "0".repeat(64))).toBe(false);
      const t = importedTranscript(file, l, l.audioDurationSec!);
      if (!t.ok) throw new Error(`${l.pdfTitle}: ${t.error}`);
      expect(t.estimated).toBe(0);
      expect(t.lines.every((x, i) => x.pt && x.endSec > x.startSec && (i === 0 || x.startSec > t.lines[i - 1]!.startSec))).toBe(true);
    }
  });
});
