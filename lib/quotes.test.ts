// QUOTE OF THE HOUR (CLAUDE.md §24; owner request, 24 Dec 2026).
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EDIT_KINDS, KIND_LABELS, UPLOAD_KINDS, filedAs, nameMismatch } from "@/lib/library";
import { quoteFile, quoteTitle } from "@/lib/quotes";
import { ALL_DAYS, LEVELS, WEEKS, buildDay, dayBit, levelAt, validateDay, weekdayOf, type AssetInfo, type Level, type PlannedSlot, type RotationState, type SegmentKind, type Week } from "@/lib/scheduler";
import { SPECIALS, SPECIAL_SONGS } from "@/lib/specials";
import { weekOfFile } from "@/lib/transcript-import";
import { readImportFiles } from "@/lib/transcript-store";
import { programDay, weekReadiness } from "@/lib/weeks";

const EPOCH = Date.UTC(2026, 0, 1, 3);
const make = (id: string, kind: SegmentKind, title: string, durationSec: number, extra: Partial<AssetInfo> = {}): AssetInfo => ({
  id, kind, title, artist: null, durationSec, weight: 1, level: null, days: ALL_DAYS, week: 1, ...extra,
});
const bed = make("bed", "bed", "Station bed", 30, { weight: 0, week: null });
const FILES = readImportFiles().filter((f) => !f.file.special);
/** Real lesson lengths; quote lengths as the owner made them: about 90 s for beginners up to 125 s for advanced. */
const LENGTH: Record<Level, number> = { beginner: 87, elementary: 86, intermediate: 100, advanced: 110 };
const quotes = WEEKS.flatMap((week) => LEVELS.flatMap((level) => Array.from({ length: 8 }, (_, i) => make(`q-${week}-${level}-${i}`, "quote", `Quote ${i} — Author`, LENGTH[level] + i * 2, { level, week }))));
const LIBRARY: AssetInfo[] = [
  ...FILES.flatMap(({ name, file }) => file.lessons.map((l) => make(`${name}/${l.pdfTitle}`, "lesson", l.pdfTitle, l.audioDurationSec!, { level: file.level, days: dayBit(file.weekday), week: weekOfFile(file) }))),
  ...WEEKS.flatMap((week) => [
    ...Array.from({ length: 8 }, (_, i) => make(`id-${week}-${i}`, "station_id", `Station-ID-${i}`, 18 + i, { week })),
    ...Array.from({ length: 8 }, (_, i) => make(`ph-${week}-${i}`, "phrase", `Phrase-${i}`, 26 + i, { week })),
    ...Array.from({ length: 3 }, (_, i) => make(`old-${week}-${i}`, "music_bed", `Music-Bed-${i}`, 180, { week })),
  ]),
  ...quotes,
];
const byId = new Map([...LIBRARY, bed].map((a) => [a.id, a]));
const program = (dayIndex: number, week: Week, rotation: RotationState = {}, library = LIBRARY, extra: { keep?: PlannedSlot[]; fromSec?: number } = {}) => {
  const of = (k: SegmentKind) => library.filter((a) => a.kind === k);
  return programDay({ dayIndex, epochUTCms: EPOCH, timeCheck: true, rotation, lessons: of("lesson"), stationIds: of("station_id"), phrases: of("phrase"), musicBeds: of("music_bed"), quotes: of("quote"), bed, ...extra }, [{ fromSec: 0, week }]);
};
const REAL_WEEKS = [...new Set(FILES.map((f) => weekOfFile(f.file)))].sort() as Week[];
/** Monday 4 January 2027 and the six days after it. */
const MONDAY = 368;

describe("the Quote kind on screen", () => {
  it("the Studio offers Lesson, Station ID, Phrase of the Hour and Quote", () => {
    expect(UPLOAD_KINDS.map((k) => KIND_LABELS[k])).toEqual(["Lesson", "Station ID", "Phrase of the Hour", "Quote"]);
    expect(EDIT_KINDS.map((k) => KIND_LABELS[k]).join()).not.toMatch(/music/i);
  });

  it("no page or component writes the words Music bed", () => {
    const files = ["app", "components"].flatMap((d) => (readdirSync(d, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx")).map((f) => `${d}/${f}`));
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((f) => /music beds?\b/i.test(readFileSync(f, "utf8")))).toEqual([]);
  });

  it("files a quote by its own name, whatever level was picked, and keeps Christmas songs as songs", () => {
    expect(filedAs("quote", "beginner", ["Quote-Advanced-Deep-Empathy-Stephen-Covey.mp3"])).toEqual({ kind: "quote", level: "advanced" });
    expect(filedAs("music_bed", null, ["Quote-Elementary-A-Kind-Heart-Washington-Irving.mp3"])).toEqual({ kind: "quote", level: "elementary" });
    expect(filedAs("quote", "intermediate", ["my-own-quote.mp3"])).toEqual({ kind: "quote", level: "intermediate" });
    expect(filedAs("quote", null, ["my-own-quote.mp3"]).level).toBeNull(); // refused: a quote needs a level
    for (const s of SPECIALS) for (const t of SPECIAL_SONGS[s.id]) expect(filedAs("quote", "beginner", [`${t} Professor Denny English Radio Choir.mp3`])).toEqual({ kind: "music_bed", level: null });
    expect(filedAs("lesson", "beginner", ["Beginner-Greetings.mp3"])).toEqual({ kind: "lesson", level: "beginner" });
    expect(nameMismatch("Quote-Beginner-It-Goes-On-Robert-Frost.mp3", "lesson", "beginner")).toMatch(/name says Quote/);
    expect(quoteFile("Beginner-Quote-Story.mp3")).toBeNull();
  });

  it("the migration moves exactly the quote files that were uploaded as Music bed", () => {
    const sql = readFileSync("drizzle/0014_quote_kind.sql", "utf8");
    expect(sql).not.toMatch(/delete from|drop /i);
    const re = new RegExp(/~ '([^']+)'/.exec(sql)![1]!);
    expect(re.test("audio/music_bed/quote-beginner-change-how-you-look-wayne-dyer-x1Y2.mp3")).toBe(true);
    for (const other of ["audio/music_bed/music-bed-sunday-breeze-x.mp3", "audio/music_bed/silent-night-peace-professor-denny-english-radio-choir-x.mp3", "audio/lesson/beginner-a-quote-beginner-loves-x.mp3"]) expect(re.test(other), other).toBe(false);
  });
});

describe("Now Playing shows Quote Title — Author Name", () => {
  it.each([
    ["Change How You Look — Wayne Dyer", "Change How You Look — Wayne Dyer"],
    ["Quote-Beginner-Change-How-You-Look-Wayne-Dyer.mp3", "Change How You Look — Wayne Dyer"],
    ["Quote-Elementary-Love-Is-the-Cure-Rumi", "Love Is the Cure — Rumi"],
    ["Quote-Intermediate-Keep-Going-Through-Hard-Times-Roy-T-Bennett.mp3", "Keep Going Through Hard Times — Roy T. Bennett"],
    ["Quote-Advanced-Keep-Moving-Forward-Martin-Luther-King-Jr", "Keep Moving Forward — Martin Luther King Jr."],
    ["Quote-Advanced-Braver-Than-You-Believe-A-A-Milne", "Braver Than You Believe — A. A. Milne"],
    ["Quote-Beginner-A-New-Idea", "A New Idea"],
  ])("%s → %s", (stored, shown) => {
    expect(quoteTitle(stored)).toBe(shown);
    expect(quoteTitle(shown)).toBe(shown);
  });

  it("the player uses it for quotes", () => {
    expect(readFileSync("components/player/station-player.tsx", "utf8")).toContain('if (s.kind === "quote") return quoteTitle(s.title);');
  });
});

describe("fair rotation per week and level", () => {
  it.each(REAL_WEEKS)("Week %i: every hour has a quote of its own level and week, between lessons, and all 8 play before any repeats", (week) => {
    let rotation: RotationState = {};
    const heard: Record<Level, string[]> = { beginner: [], elementary: [], intermediate: [], advanced: [] };
    for (let d = MONDAY; d < MONDAY + 7; d++) {
      const r = program(d, week, rotation);
      rotation = r.rotation;
      const day = buildDay(r.slots, byId, bed, weekdayOf(d, EPOCH), [{ fromSec: 0, week }]);
      expect(validateDay(day, byId, weekdayOf(d, EPOCH), [{ fromSec: 0, week }]).filter((v) => v.kind !== "back-to-back")).toEqual([]);
      expect(day.filter((s) => s.kind === "music_bed")).toEqual([]); // the old songs no longer air
      for (let h = 0; h < 24; h++) {
        const hour = day.filter((s) => s.startSec >= h * 3600 - 1e-6 && s.startSec < (h + 1) * 3600 - 1e-6);
        const mine = hour.filter((s) => s.kind === "quote");
        expect(mine.length, `day ${d} ${h}:00`).toBeGreaterThanOrEqual(1);
        for (const q of mine) {
          expect(byId.get(q.assetId)).toMatchObject({ level: levelAt(h * 3600), week });
          expect(q).toMatchObject({ durationSec: byId.get(q.assetId)!.durationSec, loop: false }); // never cut, never looped
          heard[levelAt(h * 3600)].push(q.assetId);
        }
        expect(hour.filter((s) => s.kind === "time").map((s) => s.startSec)).toEqual([h * 3600, h * 3600 + 1800]);
      }
    }
    for (const level of LEVELS) {
      const list = heard[level];
      expect(list.length).toBeGreaterThan(40);
      for (let i = 0; i + 8 <= list.length; i += 8) expect(new Set(list.slice(i, i + 8)).size, `${level} round ${i / 8 + 1}`).toBe(8);
    }
  }, 60_000);

  it.each(REAL_WEEKS)("Week %i: lessons are as before, each with no early repeat", (week) => {
    const lessonsOf = (library: AssetInfo[]) => program(MONDAY + 2, week, {}, library).slots.filter((s) => s.kind === "lesson");
    const withQuotes = lessonsOf(LIBRARY);
    const withSongs = lessonsOf(LIBRARY.filter((a) => a.kind !== "quote"));
    expect(withQuotes.length).toBeGreaterThanOrEqual(withSongs.length * 0.96);
    expect(new Set(withQuotes.map((s) => s.assetId))).toEqual(new Set(withSongs.map((s) => s.assetId)));
  }, 60_000);

  it("planning a day again from any hour keeps the round going", () => {
    let slots = program(MONDAY, 2).slots;
    for (const h of [5, 9, 14, 20]) slots = program(MONDAY, 2, {}, LIBRARY, { keep: slots, fromSec: h * 3600 }).slots;
    for (const level of LEVELS) {
      const list = slots.filter((s) => s.kind === "quote" && levelAt(s.startSec) === level).map((s) => s.assetId);
      expect(new Set(list.slice(0, 8)).size).toBe(8);
    }
  }, 60_000);

  it("a quote put in another level's hour or another week by hand airs the station bed instead", () => {
    const at = (hour: number, id: string, week: Week) => buildDay([{ id: "x", kind: "quote", assetId: id, startSec: hour * 3600 + 60, durationSec: 90 }], byId, bed, "mon", [{ fromSec: 0, week }]).find((s) => s.id === "x")!;
    expect(at(0, "q-1-beginner-0", 1).kind).toBe("quote");
    expect(at(1, "q-1-beginner-0", 1)).toMatchObject({ kind: "bed", healed: "level" });
    expect(at(0, "q-1-beginner-0", 2)).toMatchObject({ kind: "bed", healed: "week" });
  });

  it("24 and 25 December play no quotes", () => {
    const christmas = readImportFiles().filter((f) => f.file.special).flatMap(({ file }) => file.lessons.map((l) => make(l.audio!, "lesson", l.audio!.replace(/\.mp3$/, ""), l.audioDurationSec!, { level: file.level, days: dayBit(file.weekday) })));
    for (const d of [357, 358]) expect(program(d, 1, {}, [...LIBRARY, ...christmas]).slots.filter((s) => s.kind === "quote")).toEqual([]);
  }, 60_000);

  it("quotes never count for lesson minutes or Ready", () => {
    const facts = new Map();
    const strip = (lib: AssetInfo[]) => {
      const r = weekReadiness(2, lib, facts);
      return { blockers: r.blockers, cells: r.cells.map((c) => [c.count, c.haveSec, c.missing]) };
    };
    expect(strip(LIBRARY)).toEqual(strip(LIBRARY.filter((a) => a.kind !== "quote" && a.kind !== "music_bed")));
    expect(weekReadiness(2, LIBRARY, facts).cells[0]!.fillers.quotes).toBe(8);
  });
});
