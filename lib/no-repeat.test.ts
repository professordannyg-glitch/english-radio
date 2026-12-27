// NO REPEAT BEFORE ALL HAVE PLAYED (CLAUDE.md §17, §22; owner rule, 24 Dec 2026): 24 hours of 24 and 25 December and of a
// normal day in every week, title by title, also when the day is planned again (upload, transcript import, new rules).
import { describe, expect, it } from "vitest";
import { ALL_DAYS, LEVELS, WEEKS, dayBit, levelAt, weekdayOf, type AssetInfo, type Level, type PlannedSlot, type SegmentKind, type Week } from "@/lib/scheduler";
import { SPECIAL_SONGS, specialOfDay, specialOfTitle, storyOfTitle } from "@/lib/specials";
import { weekOfFile } from "@/lib/transcript-import";
import { readImportFiles } from "@/lib/transcript-store";
import { programDay } from "@/lib/weeks";

const EPOCH = Date.UTC(2026, 0, 1, 3);
const EVE = 357;
const DAY = 358;
const make = (id: string, kind: SegmentKind, title: string, durationSec: number, extra: Partial<AssetInfo> = {}): AssetInfo => ({
  id, kind, title, artist: null, durationSec, weight: 1, level: null, days: ALL_DAYS, week: 1, ...extra,
});
const bed = make("bed", "bed", "Station bed", 30, { weight: 0, week: null });

const FILES = readImportFiles();
const withScripts = new Set(FILES.map((f) => weekOfFile(f.file)));
/** The real lessons (titles and lengths) of every week with scripts; a stand-in of 16 per level and day for the others. */
const LIBRARY: AssetInfo[] = [
  ...FILES.flatMap(({ name, file }) =>
    file.lessons.map((l) => make(`${name}/${l.pdfTitle}`, "lesson", (l.audio ?? l.pdfTitle).replace(/\.mp3$/, ""), l.audioDurationSec!, { level: file.level, days: dayBit(file.weekday), week: weekOfFile(file) })),
  ),
  ...WEEKS.filter((w) => !withScripts.has(w)).flatMap((week) =>
    LEVELS.flatMap((level) => Array.from({ length: 16 }, (_, i) => make(`w${week}-${level}-${i}`, "lesson", `Week ${week} ${level} lesson ${i + 1}`, 700 + ((i * 37) % 150), { level, week }))),
  ),
  ...WEEKS.flatMap((week) => [
    ...Array.from({ length: 8 }, (_, i) => make(`id-${week}-${i}`, "station_id", `Station-ID-${i}`, 18 + i, { week })),
    ...Array.from({ length: 8 }, (_, i) => make(`ph-${week}-${i}`, "phrase", `Phrase-${i}`, 26 + i, { week })),
    ...Array.from({ length: 3 }, (_, i) => make(`mb-${week}-${i}`, "music_bed", `Bed-${i}`, 180, { week })),
  ]),
  ...(["Eve", "Day"] as const).flatMap((d) => [
    ...Array.from({ length: 8 }, (_, i) => make(`id-${d}-${i}`, "station_id", `Station-ID-Christmas-Christmas${d}-0${i}`, 19 + i)),
    ...Array.from({ length: 8 }, (_, i) => make(`ph-${d}-${i}`, "phrase", `Phrase-Christmas-Christmas${d}-0${i}`, 27 + i)),
  ]),
];
const QUOTES = WEEKS.flatMap((week) => LEVELS.flatMap((level, l) => Array.from({ length: 8 }, (_, i) => make(`q-${week}-${level}-${i}`, "quote", `Quote ${i} — Author`, 87 + l * 7 + i * 2, { level, week }))));
const SONGS = (["christmas-eve", "christmas-day"] as const).flatMap((id) => SPECIAL_SONGS[id].map((t, i) => make(`${id}-song-${i}`, "music_bed", `${t} Professor Denny English Radio Choir`, 145 + i * 5)));
/** As the live Library is: quotes, and songs that must never air. */
const WITH_QUOTES = [...LIBRARY, ...QUOTES, ...SONGS];

const program = (dayIndex: number, week: Week, assets: AssetInfo[], extra: { keep?: PlannedSlot[]; fromSec?: number } = {}) => {
  const of = (k: SegmentKind) => assets.filter((a) => a.kind === k);
  return programDay({ dayIndex, epochUTCms: EPOCH, timeCheck: true, lessons: of("lesson"), stationIds: of("station_id"), phrases: of("phrase"), musicBeds: of("music_bed"), quotes: of("quote"), bed, ...extra }, [{ fromSec: 0, week }]).slots;
};
/** The lessons booked for that day and level. */
const booked = (dayIndex: number, week: Week, level: Level, assets: AssetInfo[]) => {
  const special = specialOfDay(dayIndex, EPOCH);
  const bit = dayBit(weekdayOf(dayIndex, EPOCH));
  return assets.filter((a) => a.kind === "lesson" && a.level === level && (special ? specialOfTitle(a.title)?.id === special.id : !specialOfTitle(a.title) && a.week === week && ((a.days ?? ALL_DAYS) & bit) !== 0));
};
const hhmm = (sec: number) => new Date(sec * 1000).toISOString().slice(11, 16);
/** Every lesson of a level through the 24 hours, and each one that aired again while a booked lesson had aired fewer times. */
const follow = (slots: readonly PlannedSlot[], level: Level, pool: AssetInfo[], fromSec = 0) => {
  const plays = new Map(pool.map((a) => [a.id, 0]));
  const list: { at: string; title: string; play: number }[] = [];
  const early: string[] = [];
  for (const s of slots.filter((x) => x.kind === "lesson" && levelAt(x.startSec) === level)) {
    const asset = pool.find((a) => a.id === s.assetId);
    if (!asset) continue;
    if (s.startSec >= fromSec && plays.get(asset.id)! > Math.min(...plays.values())) early.push(`${hhmm(s.startSec)} ${asset.title}`);
    plays.set(asset.id, plays.get(asset.id)! + 1);
    list.push({ at: hhmm(s.startSec), title: asset.title, play: plays.get(asset.id)! });
  }
  return { list, early, plays };
};
const DAYS: { name: string; day: number; week: Week; assets: AssetInfo[] }[] = [
  { name: "24 December", day: EVE, week: 1, assets: WITH_QUOTES },
  { name: "25 December", day: DAY, week: 1, assets: WITH_QUOTES },
  ...WEEKS.map((week) => ({ name: `Week ${week}, a normal Wednesday`, day: 363 + 7 * (week - 1), week, assets: WITH_QUOTES })),
];

describe("NO REPEAT before every lesson of the day and level has played", () => {
  it.each(DAYS)("$name: 24 hours, title by title", ({ name, day, week, assets }) => {
    const slots = program(day, week, assets);
    const report = [`\n${name}`];
    for (const level of LEVELS) {
      const pool = booked(day, week, level, assets);
      expect(pool.length, level).toBeGreaterThanOrEqual(15);
      const { list, early } = follow(slots, level, pool);
      report.push(`  ${level}, ${pool.length} lessons`, ...list.map((l) => `    ${l.at} ${l.play > 1 ? `(play ${l.play}) ` : ""}${l.title}`));
      expect(early, `${name} ${level}`).toEqual([]);
      // The first round is the whole list, each title once.
      const first = list.slice(0, pool.length).map((l) => l.title);
      expect(new Set(first).size, `${name} ${level}`).toBe(pool.length);
      expect(new Set(first)).toEqual(new Set(pool.map((a) => a.title)));
    }
    if (process.env.SHOW_DAYS) console.info(report.join("\n"));
  }, 60_000);

  it.each(DAYS)("$name: planning the day again, hour after hour, never starts the list over", ({ name, day, week, assets }) => {
    let slots = program(day, week, assets);
    for (let hour = 1; hour < 24; hour += specialOfDay(day, EPOCH) ? 3 : 1) {
      slots = program(day, week, assets, { keep: slots, fromSec: hour * 3600 });
      for (const level of LEVELS) expect(follow(slots, level, booked(day, week, level, assets)).early, `${name} ${level}, planned again at ${hour}:00`).toEqual([]);
    }
  }, 120_000);

  it.each(DAYS)("$name: lessons uploaded during the day all play before anything repeats", ({ name, day, week, assets }) => {
    const special = specialOfDay(day, EPOCH);
    // Per level, 5 lessons are not in the Library yet until 14:00.
    const late = new Set(LEVELS.flatMap((level) => booked(day, week, level, assets).slice(0, 5).map((a) => a.id)));
    const morning = program(day, week, assets.filter((a) => !late.has(a.id)));
    const slots = program(day, week, assets, { keep: morning, fromSec: 14 * 3600 });
    for (const level of LEVELS) {
      const { early, plays } = follow(slots, level, booked(day, week, level, assets), 14 * 3600);
      expect(early, `${name} ${level}`).toEqual([]);
      if (special) expect(Math.min(...plays.values()), `${name} ${level}`).toBeGreaterThanOrEqual(1);
    }
  }, 60_000);

  it.each([EVE, DAY])("day %i: the same carol at another level stays apart", (day: number) => {
    const slots = program(day, 1, WITH_QUOTES).filter((s) => s.kind === "lesson");
    const byId = new Map(WITH_QUOTES.map((a) => [a.id, a]));
    const last = new Map<string, number>();
    const gaps: number[] = [];
    for (const s of slots) {
      const story = storyOfTitle(byId.get(s.assetId!)!.title);
      if (last.has(story)) gaps.push(s.startSec - last.get(story)!);
      last.set(story, s.startSec);
    }
    expect(last.size).toBe(15); // the same 15 carols at all four levels
    gaps.sort((a, b) => a - b);
    expect(gaps[Math.floor(gaps.length / 2)]!).toBeGreaterThan(2.5 * 3600);
    expect(gaps.filter((g) => g < 1.5 * 3600).length).toBeLessThanOrEqual(gaps.length * 0.1);
  }, 60_000);
});

