// CHRISTMAS SPECIAL, 24–25 December 2026 (CLAUDE.md §22).
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  FILLER_MEMORY_KEY, ALL_DAYS, DAY_SEC, LEVELS, TIME_CHECK_SEC, WEEKS, auditRepeats, buildDay, dayBit, dayClock, levelAt, validateDay, weekdayOf,
  type AssetInfo, type DayWeeks, type Level, type PlannedSlot, type RotationState, type SegmentKind,
} from "@/lib/scheduler";
import { SPECIALS, SPECIAL_SONGS, songOfTitle, specialOfDay, specialOfTitle } from "@/lib/specials";
import { importFileErrors, importedTranscript, matchLessons, syncProven, weekOfFile, type ImportFile, type LibraryLesson } from "@/lib/transcript-import";
import { readImportFiles, weekOfFileName } from "@/lib/transcript-store";
import { programDay, specialOnAir, weekReadiness } from "@/lib/weeks";

const EPOCH = Date.UTC(2026, 0, 1, 3); // midnight of 1 Jan 2026 in America/Sao_Paulo
const CHRISTMASES = SPECIALS.filter((s) => s.id.startsWith("christmas"));
const EVE = 357;
const DAY = 358;
const WEEK_1: DayWeeks = [{ fromSec: 0, week: 1 }];

const FILES = readdirSync("data/transcripts")
  .filter((f) => f.startsWith("christmas-"))
  .map((name) => ({ name, file: JSON.parse(readFileSync(`data/transcripts/${name}`, "utf8")) as ImportFile }));

const make = (id: string, kind: SegmentKind, title: string, durationSec: number, extra: Partial<AssetInfo> = {}): AssetInfo => ({
  id, kind, title, artist: null, durationSec, weight: 1, level: null, days: ALL_DAYS, week: 1, ...extra,
});
const bed = make("bed", "bed", "Station bed", 30, { weight: 0, week: null });

/** The Christmas audio as the owner filed it (Week 1, Thursday and Friday), with the real lesson lengths. */
const CHRISTMAS: AssetInfo[] = [
  ...FILES.flatMap(({ file }) =>
    file.lessons.map((l) => make(l.audio!, "lesson", l.audio!.replace(/\.mp3$/, ""), l.audioDurationSec!, { level: file.level, days: dayBit(file.weekday) })),
  ),
  ...(["Eve", "Day"] as const).flatMap((d) => {
    const days = dayBit(d === "Eve" ? "thu" : "fri");
    return [
      ...Array.from({ length: 8 }, (_, i) => make(`id-${d}-${i}`, "station_id", `Station-ID-Christmas-Christmas${d}-0${i + 1}`, 19 + i, { days })),
      ...Array.from({ length: 8 }, (_, i) => make(`ph-${d}-${i}`, "phrase", `Phrase-Christmas-Christmas${d}-0${i + 1}-Peace`, 27 + i * 0.6, { days })),
      ...["Bells-and-Peace", "Joyful-Morning", "Warm-Home"].map((t) => make(`mb-${d}-${t}`, "music_bed", `Music-Bed-Christmas-Christmas${d}-Christmas-${t}`, 180, { days })),
    ];
  }),
];
/** Normal weeks: 16 lessons per level every day, plus fillers. */
const NORMAL: AssetInfo[] = [
  ...LEVELS.flatMap((level) => Array.from({ length: 16 }, (_, i) => make(`${level}-${i}`, "lesson", `${level}-lesson-${i}`, 690 + i * 5, { level }))),
  ...Array.from({ length: 6 }, (_, i) => make(`id-${i}`, "station_id", `Station-ID-${i}`, 20 + i)),
  ...Array.from({ length: 6 }, (_, i) => make(`ph-${i}`, "phrase", `Phrase-${i}`, 28 + i)),
  ...Array.from({ length: 3 }, (_, i) => make(`mb-${i}`, "music_bed", `Music-Bed-${i}`, 120)),
];
const ALL = [...CHRISTMAS, ...NORMAL];

const program = (dayIndex: number, assets: AssetInfo[], extra: { rotation?: RotationState; keep?: PlannedSlot[]; fromSec?: number } = {}) => {
  const of = (k: SegmentKind) => assets.filter((a) => a.kind === k);
  return programDay({ dayIndex, epochUTCms: EPOCH, timeCheck: true, lessons: of("lesson"), stationIds: of("station_id"), phrases: of("phrase"), musicBeds: of("music_bed"), quotes: of("quote"), bed, ...extra }, WEEK_1);
};
const build = (dayIndex: number, slots: PlannedSlot[], assets: AssetInfo[] = ALL) =>
  buildDay(slots, new Map([...assets, bed].map((a) => [a.id, a])), bed, weekdayOf(dayIndex, EPOCH), WEEK_1, specialOfDay(dayIndex, EPOCH));
const problems = (dayIndex: number, slots: PlannedSlot[]) =>
  validateDay(build(dayIndex, slots), new Map([...ALL, bed].map((a) => [a.id, a])), weekdayOf(dayIndex, EPOCH), WEEK_1, specialOfDay(dayIndex, EPOCH));
const isLesson = (s: { kind: string }) => s.kind === "lesson";
/** Lessons per level on both days: the first 4 + the 11 top-ups the owner added on 24 December. */
const PER_LEVEL = 15;
/** The first lessons of each special, four per level; every other Christmas lesson is a top-up. */
const FIRST = {
  "christmas-eve": /(Silent-Night|O-Holy-Night|Joy-to-the-World|Away-in-a-Manger)$/,
  "christmas-day": /-(Hark|God-Rest-Ye-Merry-Gentlemen|O-Come-All-Ye-Faithful|The-First-Noel)$/,
} as const;
const isTopUpOf = (id: keyof typeof FIRST, title: string) => title.startsWith("Christmas-") && specialOfTitle(title)?.id === id && !FIRST[id].test(title.replace(/\.mp3$/, ""));
const isTopUp = (title: string) => isTopUpOf("christmas-eve", title);
const isDayTopUp = (title: string) => isTopUpOf("christmas-day", title);

describe("CHRISTMAS SPECIAL: the dates", () => {
  it("is on only on 24 and 25 December 2026, station time, and off again on 26 December at 00:00", () => {
    const at = (iso: string) => specialOfDay(dayClock(Date.parse(iso), EPOCH).dayIndex, EPOCH)?.label ?? null;
    expect(at("2026-12-23T23:59:59-03:00")).toBeNull();
    expect(at("2026-12-24T00:00:00-03:00")).toBe("Christmas Eve Special");
    expect(at("2026-12-24T23:59:59-03:00")).toBe("Christmas Eve Special");
    expect(at("2026-12-25T00:00:00-03:00")).toBe("Christmas Day Special");
    expect(at("2026-12-25T23:59:59-03:00")).toBe("Christmas Day Special");
    expect(at("2026-12-26T00:00:00-03:00")).toBeNull();
    for (let d = 0; d < 1500; d++) expect(specialOfDay(d, EPOCH)?.id.startsWith("christmas") ?? false).toBe(d === EVE || d === DAY);
    for (const s of CHRISTMASES) expect(s.greeting).toContain("Merry Christmas");
  });

  it("knows its own audio by file name, and nothing else", () => {
    for (const t of ["Christmas-ChristmasEve-Beginner-Florida-Joy-to-the-World", "Station-ID-Christmas-ChristmasEve-01", "Phrase Christmas ChristmasEve 08 God with us", "Music-Bed-Christmas-ChristmasEve-Christmas-Warm-Home"]) {
      expect(specialOfTitle(t)?.id, t).toBe("christmas-eve");
    }
    expect(specialOfTitle("Christmas-ChristmasDay-Advanced-California-Hark")?.id).toBe("christmas-day");
    // No lesson of Week 1 or 2 is mistaken for one, Christmas words or not.
    for (const { file } of readImportFiles().filter((f) => !f.file.special)) for (const l of file.lessons) expect(specialOfTitle(l.audio ?? l.pdfTitle)).toBeNull();
  });
});

describe("CHRISTMAS SPECIAL: what plays", () => {
  const eve = program(EVE, ALL);
  const day = program(DAY, ALL, { rotation: eve.rotation });

  it.each([[EVE, "christmas-eve", eve.slots], [DAY, "christmas-day", day.slots]] as const)("day %i plays only %s audio, each hour only its own level", (d, id, slots) => {
    const built = build(d, slots);
    expect(problems(d, slots).filter((v) => v.kind !== "back-to-back")).toEqual([]);
    for (const s of built) if (s.kind !== "time" && s.kind !== "bed") expect(specialOfTitle(s.title)?.id, s.title).toBe(id);
    for (let h = 0; h < 24; h++) {
      const lessons = built.filter((s) => isLesson(s) && Math.floor(s.startSec / 3600) === h);
      // Never the same lesson twice in one hour.
      const different = new Set(lessons.map((s) => s.assetId)).size;
      expect(different, `${h}:00`).toBe(lessons.length);
      expect(different, `${h}:00`).toBeGreaterThanOrEqual(4);
      for (const s of lessons) {
        expect(s.level).toBe(levelAt(h * 3600));
        expect(s.endSec).toBeLessThanOrEqual((h + 1) * 3600 + 1e-6);
      }
    }
  });

  it("no lesson repeats before all the others of its level have aired, all day long: 15 on the 24th and 15 on the 25th", () => {
    const n = PER_LEVEL;
    for (const slots of [eve.slots, day.slots]) {
      const byId = new Map(CHRISTMAS.map((a) => [a.id, a]));
      for (const level of LEVELS) {
        const order = slots.filter((s) => isLesson(s) && byId.get(s.assetId!)!.level === level).map((s) => s.assetId);
        expect(order.length).toBeGreaterThanOrEqual(24);
        for (let i = 0; i < order.length; i += n) expect(new Set(order.slice(i, i + n)).size).toBe(order.slice(i, i + n).length);
        expect(new Set(order).size).toBe(n); // every lesson of the level airs
        for (let i = 1; i < order.length; i++) expect(order[i]).not.toBe(order[i - 1]);
      }
    }
  });

  it("24 hours, every level, both days: a lesson comes back only after ALL 14 others of its level have aired", () => {
    for (const slots of [eve.slots, day.slots]) {
      for (const level of LEVELS) {
        const order = slots.filter((s) => isLesson(s) && levelAt(s.startSec) === level).map((s) => s.assetId!);
        for (let i = 0; i < order.length; i++) {
          const next = order.indexOf(order[i]!, i + 1);
          if (next > 0) expect(new Set(order.slice(i + 1, next)).size, `${level} ${order[i]}`).toBe(PER_LEVEL - 1);
        }
      }
      for (const r of auditRepeats(slots)) {
        expect(r).toMatchObject({ lessons: PER_LEVEL, early: 0 });
        expect(r.closestSec!, r.level).toBeGreaterThan(8 * 3600); // never in the level's next hour either
      }
    }
  });

  it("24 December as it really went: 4 lessons per level until 11:30, then 15; what played this morning waits until all the others have played", () => {
    const morning = program(EVE, ALL.filter((a) => !isTopUp(a.title))).slots;
    const kept = program(EVE, ALL, { keep: morning, fromSec: 11.5 * 3600 }).slots;
    for (const fromSec of [11.5 * 3600, 15 * 3600, 15.5 * 3600, 16 * 3600]) {
      const { slots } = program(EVE, ALL, { keep: kept, fromSec });
      expect(slots.filter((s) => s.startSec < fromSec)).toEqual(kept.filter((s) => s.startSec < fromSec));
      expect(problems(EVE, slots).filter((v) => v.kind !== "back-to-back")).toEqual([]);
      for (const level of LEVELS) {
        const pool = CHRISTMAS.filter((a) => a.kind === "lesson" && a.level === level && specialOfTitle(a.title)?.id === "christmas-eve").map((a) => a.id);
        const plays = new Map(pool.map((id) => [id, 0]));
        for (const s of slots.filter((x) => isLesson(x) && levelAt(x.startSec) === level)) {
          // Whatever airs from now on is always one of the lessons heard the fewest times today.
          if (s.startSec >= fromSec) expect(plays.get(s.assetId!), `${level} ${s.assetId}`).toBe(Math.min(...plays.values()));
          plays.set(s.assetId!, plays.get(s.assetId!)! + 1);
        }
        expect(Math.min(...plays.values()), level).toBeGreaterThanOrEqual(1); // all 15 air today
      }
    }
  });

  it("station IDs and phrases rotate: every one airs before any repeats that day", () => {
    for (const slots of [eve.slots, day.slots]) {
      for (const [kind, size] of [["station_id", 8], ["phrase", 8]] as const) {
        const order = slots.filter((s) => s.kind === kind).map((s) => s.assetId);
        expect(order.length).toBeGreaterThan(size);
        for (let i = 0; i < order.length; i += size) expect(new Set(order.slice(i, i + size)).size).toBe(order.slice(i, i + size).length);
      }
      // Fillers also play between lessons, not only at the end of the hour.
      const heard = slots.filter((s) => s.kind !== "bed");
      const between = heard.filter((s, i) => (s.kind === "phrase" || s.kind === "station_id") && isLesson(heard[i - 1] ?? s) && isLesson(heard[i + 1] ?? s));
      expect(between.length).toBeGreaterThan(20);
    }
  });

  it("keeps the live time announcement at every :00 and :30", () => {
    for (const [d, slots] of [[EVE, eve.slots], [DAY, day.slots]] as const) {
      const times = build(d, slots).filter((s) => s.kind === "time");
      expect(times.map((s) => s.startSec)).toEqual(Array.from({ length: 48 }, (_, i) => i * 1800));
      for (const s of times) expect(s.durationSec).toBe(TIME_CHECK_SEC);
    }
  });

  it("top-ups uploaded in the middle of Christmas Eve join the running rotation: all 15 air before any repeats", () => {
    const first = ALL.filter((a) => !isTopUp(a.title));
    const morning = program(EVE, first).slots;
    const fromSec = 11.5 * 3600; // the owner added them at about 11:15
    const { slots } = program(EVE, ALL, { keep: morning, fromSec });
    expect(slots.filter((s) => s.startSec < fromSec)).toEqual(morning.filter((s) => s.startSec < fromSec));
    expect(problems(EVE, slots).filter((v) => v.kind !== "back-to-back")).toEqual([]);
    const byId = new Map(CHRISTMAS.map((a) => [a.id, a]));
    for (const level of LEVELS) {
      const later = slots.filter((s) => s.startSec >= fromSec && isLesson(s) && byId.get(s.assetId!)!.level === level).map((s) => s.assetId!);
      const topUps = CHRISTMAS.filter((a) => a.level === level && isTopUp(a.title)).map((a) => a.id);
      expect(topUps).toHaveLength(11);
      // Every top-up airs today, and none of them a second time before all eleven have aired.
      const order = later.filter((id) => topUps.includes(id));
      expect(new Set(order.slice(0, 11)), level).toEqual(new Set(topUps));
      for (let i = 1; i < later.length; i++) expect(later[i]).not.toBe(later[i - 1]);
    }
  });

  it("the Christmas Eve top-ups change nothing on 25 and 26 December", () => {
    const first = ALL.filter((a) => !isTopUp(a.title));
    const rotation = { "station_id:w1": { cycle: 2, played: ["id-1"] } };
    expect(program(DAY, ALL, { rotation })).toEqual(program(DAY, first, { rotation }));
    expect(program(DAY + 1, ALL, { rotation })).toEqual(program(DAY + 1, first, { rotation }));
    expect(program(DAY, ALL).slots.some((s) => s.assetId && isTopUp(s.assetId))).toBe(false);
  });

  it("the Christmas Day top-ups change nothing on 24 and 26 December", () => {
    const first = ALL.filter((a) => !isDayTopUp(a.title));
    expect(ALL.length - first.length).toBe(44);
    const rotation = { "station_id:w1": { cycle: 2, played: ["id-1"] } };
    for (const d of [EVE, DAY + 1]) expect(program(d, ALL, { rotation })).toEqual(program(d, first, { rotation }));
    // On the 25th all eleven air at every level, and they are the only change to which lessons are used.
    for (const level of LEVELS) {
      const topUps = CHRISTMAS.filter((a) => a.level === level && isDayTopUp(a.title)).map((a) => a.id);
      expect(topUps).toHaveLength(11);
      expect(topUps.every((id) => day.slots.some((s) => s.assetId === id)), level).toBe(true);
    }
  });

  it("is the same for every listener, whatever order the Library comes in", () => {
    expect(program(EVE, [...ALL].reverse())).toEqual(eve);
  });

  it("starts in the middle of today: what already aired stays, everything after is Christmas Eve only", () => {
    // This morning's programme, made before the special existed: Week 1 mixed with the Christmas audio filed on Thursday.
    const plain = ALL.map((a) => ({ ...a, title: a.id }));
    const morning = program(EVE, plain).slots;
    for (const fromSec of [11 * 3600, 11.5 * 3600]) {
      const keep = morning.filter((s) => s.startSec < fromSec);
      const { slots } = program(EVE, ALL, { keep: morning, fromSec });
      expect(slots.slice(0, keep.length)).toEqual(keep);
      const after = build(EVE, slots).filter((s) => s.startSec >= fromSec);
      expect(after[0]).toMatchObject({ kind: "time", startSec: fromSec });
      for (const s of after) if (s.kind !== "time" && s.kind !== "bed") expect(specialOfTitle(s.title)?.id).toBe("christmas-eve");
      for (const s of after.filter(isLesson)) expect(s.level).toBe(levelAt(s.startSec));
      expect(after.at(-1)!.endSec).toBe(DAY_SEC);
      expect(problems(EVE, slots).filter((v) => v.kind !== "back-to-back")).toEqual([]);
    }
  });
});

describe("CHRISTMAS SPECIAL: normal programming comes back by itself", () => {
  const before = program(EVE - 1, ALL);
  const eve = program(EVE, ALL, { rotation: before.rotation });
  const day = program(DAY, ALL, { rotation: eve.rotation });

  it("26 December 00:00 plays exactly the lessons it would have played without a special", () => {
    const after = program(DAY + 1, ALL, { rotation: day.rotation });
    expect(after.slots.filter(isLesson).map((s) => s.assetId)).toEqual(program(DAY + 1, NORMAL, { rotation: before.rotation }).slots.filter(isLesson).map((s) => s.assetId));
    expect(after.slots.some((s) => CHRISTMAS.some((c) => c.id === s.assetId))).toBe(false);
    expect(after.slots[0]).toMatchObject({ kind: "time", startSec: 0 });
    expect(problems(DAY + 1, after.slots).filter((v) => v.kind !== "back-to-back")).toEqual([]);
  });

  it("the weeks' own filler rotations pass through both days untouched", () => {
    for (const [key, state] of Object.entries(before.rotation)) if (key !== FILLER_MEMORY_KEY) expect(day.rotation[key], key).toEqual(state);
  });

  it("Christmas audio never airs on another day, not even in a hand-made programme", () => {
    for (const d of [EVE - 7, DAY + 1, EVE + 7, DAY + 7, DAY + 365]) {
      expect(program(d, ALL).slots.some((s) => CHRISTMAS.some((c) => c.id === s.assetId))).toBe(false);
      const c = CHRISTMAS.find((a) => a.level === "beginner")!;
      expect(build(d, [{ id: "x", kind: "lesson", assetId: c.id, startSec: 60, durationSec: c.durationSec }]).find((s) => s.id === "x")).toMatchObject({ kind: "bed", healed: "day" });
    }
    const eveLesson = CHRISTMAS.find((a) => a.level === "beginner")!;
    expect(specialOfTitle(eveLesson.title)?.id).toBe("christmas-day"); // files sort day before eve
    expect(build(EVE, [{ id: "x", kind: "lesson", assetId: eveLesson.id, startSec: 60, durationSec: 60 }]).find((s) => s.id === "x")?.kind).toBe("bed");
  });

  it("does not change any week's readiness", () => {
    const facts = new Map(ALL.map((a) => [a.id, { portuguese: true, proven: true }]));
    for (const w of WEEKS) expect(weekReadiness(w, ALL, facts)).toEqual(weekReadiness(w, NORMAL, facts));
  });

  it("if a level had no Christmas lesson, the normal week would play instead of silence or another level", () => {
    const without = ALL.filter((a) => !(a.level === "advanced" && specialOfTitle(a.title)?.id === "christmas-eve"));
    expect(specialOnAir(EVE, EPOCH, without)).toBeNull();
    expect(specialOnAir(EVE, EPOCH, ALL)?.id).toBe("christmas-eve");
    const slots = program(EVE, without).slots;
    expect(slots.some((s) => CHRISTMAS.some((c) => c.id === s.assetId))).toBe(false);
    expect(slots.filter(isLesson).length).toBeGreaterThan(48);
  });
});

describe("CHRISTMAS SPECIAL: transcripts", () => {
  /** The Library as the owner may have filed it: any week, any day. */
  const library: LibraryLesson[] = CHRISTMAS.filter(isLesson).map((a, i) => ({ id: a.id, title: a.title, kind: a.kind, level: a.level as Level, days: 1 << i % 7, week: (i % 4) + 1, durationSec: a.durationSec }));

  it("has 8 files: 15 lessons per level on Christmas Eve and on Christmas Day, 120 in all", () => {
    expect(FILES.map((f) => f.name).sort()).toEqual(CHRISTMASES.flatMap((s) => LEVELS.map((l) => `${s.id}-${l}.json`)).sort());
    for (const { name, file } of FILES) {
      expect(importFileErrors(file)).toEqual([]);
      expect(name).toBe(`${file.special}-${file.level}.json`);
      expect(file.weekday).toBe(file.special === "christmas-eve" ? "thu" : "fri");
      expect(file.lessons).toHaveLength(PER_LEVEL);
      expect(file.lessons.filter((l) => isTopUp(l.audio!) || isDayTopUp(l.audio!))).toHaveLength(11);
      for (const l of file.lessons) {
        expect(specialOfTitle(l.audio!)?.id).toBe(file.special);
        expect(l.audio!.toLowerCase()).toContain(`-${file.level}-`);
      }
    }
    // Offered for an uploaded lesson whatever week and day it is filed under, but never part of a week's own import.
    expect(readImportFiles({ week: 4, level: "beginner", days: ["mon"], specials: true }).map((f) => f.name).filter((n) => !n.startsWith("new-years")).sort()).toEqual(["christmas-day-beginner.json", "christmas-eve-beginner.json", "week-4-monday-beginner.json"]);
    expect(readImportFiles({ week: 1 }).some((f) => f.file.special)).toBe(false);
    expect(FILES.every((f) => weekOfFile(f.file) === 0 && weekOfFileName(f.name) === 0)).toBe(true);
  });

  it("matches every script to one lesson with exactly the same title, level and day", () => {
    const used = new Set<string>();
    for (const { file } of FILES) {
      for (const r of matchLessons(file, library)) {
        if (r.status !== "matched") throw new Error(`${r.lesson.pdfTitle}: ${r.status}`);
        expect(r.method).toBe("exact");
        expect(r.asset.title).toBe(r.lesson.audio!.replace(/\.mp3$/, ""));
        expect(r.asset.level).toBe(file.level);
        used.add(r.asset.id);
      }
    }
    expect(used.size).toBe(120);
  });

  it("never guesses: a missing title stays unmatched, two copies are ambiguous, and a week's scripts never take a Christmas lesson", () => {
    const { file } = FILES[0]!;
    const own = file.lessons[0]!.audio!.replace(/\.mp3$/, "");
    expect(matchLessons(file, library.filter((l) => l.title !== own))[0]!.status).toBe("unmatched");
    expect(matchLessons(file, [...library, { ...library.find((l) => l.title === own)!, id: "copy" }])[0]!.status).toBe("ambiguous");
    const week: ImportFile = { source: "x.pdf", level: file.level, weekday: "thu", week: 1, lessons: [{ ...file.lessons[0]! }] };
    expect(matchLessons(week, library.map((l) => ({ ...l, week: 1, days: ALL_DAYS })))[0]!.status).toBe("unmatched");
  });

  it("every line has Portuguese and an exact, increasing start, and every lesson's sync is proven on its audio", () => {
    const bad: string[] = [];
    for (const { file } of FILES) {
      for (const l of file.lessons) {
        expect(syncProven(l, l.syncProof!.sha256), l.pdfTitle).toBe(true);
        expect(syncProven(l, "0".repeat(64))).toBe(false);
        const t = importedTranscript(file, l, l.audioDurationSec!);
        if (!t.ok) throw new Error(`${l.pdfTitle}: ${t.error}`);
        expect(t.estimated).toBe(0);
        expect(t.lines).toHaveLength(l.lines.length);
        for (const [i, line] of t.lines.entries()) if (!line.pt || line.pt === line.en || line.startSec !== l.lines[i]!.startSec || line.startSec >= l.audioDurationSec!) bad.push(`${l.pdfTitle} ${i}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("REPEATS IN THE NORMAL WEEKS (CLAUDE.md §17): every week with scripts, every day, every level, real lesson lengths", () => {
  const files = readImportFiles().filter((f) => !f.file.special);
  const library = [
    ...files.flatMap(({ name, file }) => file.lessons.map((l) => make(`${name}/${l.pdfTitle}`, "lesson", (l.audio ?? l.pdfTitle).replace(/\.mp3$/, ""), l.audioDurationSec!, { level: file.level, days: dayBit(file.weekday), week: weekOfFile(file) }))),
    ...WEEKS.flatMap((week) => [
      ...Array.from({ length: 8 }, (_, i) => make(`id-w${week}-${i}`, "station_id", `Station-ID-${i}`, 18 + i, { week })),
      ...Array.from({ length: 8 }, (_, i) => make(`ph-w${week}-${i}`, "phrase", `Phrase-${i}`, 26 + i, { week })),
      ...Array.from({ length: 3 }, (_, i) => make(`mb-w${week}-${i}`, "music_bed", `Bed-${i}`, 180, { week })),
    ]),
  ];
  const of = (k: SegmentKind) => library.filter((a) => a.kind === k);
  it.each([...new Set(files.map((f) => weekOfFile(f.file)))].sort())("Week %i: no repeat before all others aired, and at least 7 hours between two plays", (week) => {
    for (let d = DAY + 1; d < DAY + 8; d++) {
      const { slots } = programDay({ dayIndex: d, epochUTCms: EPOCH, timeCheck: true, lessons: of("lesson"), stationIds: of("station_id"), phrases: of("phrase"), musicBeds: of("music_bed"), bed }, [{ fromSec: 0, week: week as 1 }]);
      const weekday = weekdayOf(d, EPOCH);
      for (const r of auditRepeats(slots)) {
        const pool = library.filter((a) => a.kind === "lesson" && a.level === r.level && a.week === week && a.days === dayBit(weekday));
        expect(r, `${weekday} ${r.level}`).toMatchObject({ lessons: pool.length, early: 0 });
        expect(r.closestSec!, `${weekday} ${r.level}`).toBeGreaterThanOrEqual(7 * 3600);
      }
    }
  }, 60_000);
});

describe("CHRISTMAS QUOTES: the week's quotes play on 24 and 25 December, never a song (CLAUDE.md §22, §24)", () => {
  const CHOIR = "Professor Denny English Radio Choir";
  /** The Library as it is: the active week's quotes, another week's, and songs that must never air. */
  const QUOTES = ([1, 2] as const).flatMap((week) => LEVELS.flatMap((level, l) => Array.from({ length: 8 }, (_, i) => make(`q${week}-${level}-${i}`, "quote", `Quote ${i} — Author`, 87 + l * 7 + i * 2, { level, week }))));
  const SONGS = (["christmas-eve", "christmas-day"] as const).flatMap((id) => SPECIAL_SONGS[id].map((t, i) => make(`${id}-${i}`, "music_bed", `${t} ${CHOIR}`, 145 + i * 5)));
  const live = [...ALL, ...QUOTES, ...SONGS];
  const byId = new Map([...live, bed].map((a) => [a.id, a]));
  const eve = program(EVE, live);
  const day = program(DAY, live, { rotation: eve.rotation });
  const DAYS = [[EVE, eve.slots], [DAY, day.slots]] as const;
  const quotesOf = (slots: readonly PlannedSlot[], level: Level) => slots.filter((s) => s.kind === "quote" && levelAt(s.startSec) === level).map((s) => s.assetId!);

  it("knows all 16 songs by name, however the file name is written, and the day each belongs to", () => {
    for (const id of ["christmas-eve", "christmas-day"] as const) {
      expect(SPECIAL_SONGS[id]).toHaveLength(8);
      for (const song of SPECIAL_SONGS[id]) {
        const clean = `${song} ${CHOIR}`;
        for (const stored of [clean, `${clean}.mp3`, clean.replace(/ /g, "-"), `Music-Bed-${clean.replace(/[ ()]+/g, "-")}`, `Music-Bed-Christmas-ChristmasEve-${clean}`]) {
          expect(songOfTitle(stored)?.title, stored).toBe(clean);
          expect(songOfTitle(stored)?.special.id, stored).toBe(id);
          expect(specialOfTitle(stored)?.id, stored).toBe(id);
        }
      }
    }
    // Only the choir's own recordings: lessons about the same carols stay lessons.
    for (const t of ["Silent Night (Peace)", "Christmas-ChristmasEve-Beginner-WashingtonDC-Silent-Night", "Music-Bed-Christmas-ChristmasEve-Christmas-Warm-Home"]) expect(songOfTitle(t)).toBeNull();
  });

  it.each(DAYS)("day %i: no song at all, a quote between the lessons of every hour, of its own level and week", (d, slots) => {
    expect(slots.filter((s) => s.kind === "music_bed")).toEqual([]);
    const built = build(d, slots, live);
    expect(validateDay(built, byId, weekdayOf(d, EPOCH), WEEK_1, specialOfDay(d, EPOCH)).filter((v) => v.kind !== "back-to-back")).toEqual([]);
    expect(built.filter((s) => s.kind === "time").map((s) => s.startSec)).toEqual(Array.from({ length: 48 }, (_, i) => i * 1800));
    for (const s of built.filter((x) => x.kind === "quote")) {
      expect(byId.get(s.assetId)).toMatchObject({ level: levelAt(s.startSec), week: 1 });
      expect(s.durationSec).toBeCloseTo(byId.get(s.assetId)!.durationSec, 2); // never cut
    }
    for (let h = 0; h < 24; h++) {
      const kinds = slots.filter((s) => Math.floor(s.startSec / 3600) === h && (isLesson(s) || s.kind === "quote")).map((s) => s.kind[0]).join("");
      expect(kinds, `${h}:00`).toMatch(/ql/);
      expect(kinds).not.toMatch(/qq/); // one filler at a time (§28)
      expect(kinds.match(/l/g)!.length, `${h}:00`).toBeGreaterThanOrEqual(4);
    }
    for (const s of built.filter((x) => x.kind === "bed")) expect(s.durationSec).toBeLessThan(150);
    for (const r of auditRepeats(slots)) expect(r).toMatchObject({ lessons: PER_LEVEL, early: 0 });
  });

  it.each(DAYS)("day %i: all 8 quotes of a level play before any repeats", (_, slots) => {
    for (const level of LEVELS) {
      const order = quotesOf(slots, level);
      expect(order.length, level).toBeGreaterThanOrEqual(6);
      for (let i = 0; i < order.length; i += 8) expect(new Set(order.slice(i, i + 8)).size).toBe(order.slice(i, i + 8).length);
    }
  });

  it("switching this evening keeps what aired; from then on quotes play and no lesson repeats early", () => {
    const aired = program(EVE, ALL).slots.map((s) => (s.kind === "phrase" ? { ...s, kind: "music_bed" as const, assetId: "christmas-eve-0" } : s));
    const fromSec = 20 * 3600;
    const { slots } = program(EVE, live, { keep: aired, fromSec });
    expect(slots.filter((s) => s.startSec < fromSec)).toEqual(aired.filter((s) => s.startSec < fromSec));
    const later = slots.filter((s) => s.startSec >= fromSec);
    expect(later.some((s) => s.kind === "music_bed")).toBe(false);
    for (let h = 20; h < 24; h++) expect(later.some((s) => s.kind === "quote" && Math.floor(s.startSec / 3600) === h)).toBe(true);
    for (const r of auditRepeats(slots)) expect(r.early).toBe(0);
  });

  it("the weeks don't notice: quote rotation passes through, and 26 December has its own lessons", () => {
    const rotation = { "quote:beginner:w1": { cycle: 3, played: ["q1-beginner-2"] } };
    const through = program(DAY, live, { rotation }).rotation;
    expect(through["quote:beginner:w1"]).toEqual(rotation["quote:beginner:w1"]);
    const lessonsOf = (r: { slots: PlannedSlot[] }) => r.slots.filter(isLesson).map((s) => s.assetId);
    expect(lessonsOf(program(DAY + 1, live, { rotation: through }))).toEqual(lessonsOf(program(DAY + 1, [...NORMAL, ...QUOTES], { rotation })));
    const facts = new Map(ALL.map((a) => [a.id, { portuguese: true, proven: true }]));
    for (const w of WEEKS) expect(weekReadiness(w, live, facts).blockers).toEqual(weekReadiness(w, ALL, facts).blockers);
  });
});
