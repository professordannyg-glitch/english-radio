import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { LEVELS, buildDay, dayBit, dayFits, levelAt, type AssetInfo, type Level, type PlannedSlot } from "@/lib/scheduler";
import { attachTranscripts, hasPortuguese, liveHighlightIndex, prepareTranscript, transcriptVersion } from "@/lib/transcript";
import {
  checkSync,
  importFileErrors,
  importScriptText,
  importedTranscript,
  matchLessons,
  measuredTimesFit,
  repairBrokenLetters,
  syncProven,
  titleScore,
  weekOfFile,
  type ImportFile,
  type ImportLesson,
  type LibraryLesson,
} from "@/lib/transcript-import";
import { readImportFiles, weekOfFileName } from "@/lib/transcript-store";

const MONDAY_ADVANCED_FILE = JSON.parse(readFileSync("data/transcripts/monday-advanced.json", "utf8")) as ImportFile;
/** The first 15 lessons (without the top-up of 23 Dec 2026), as the matching tests below expect. */
const MONDAY_ADVANCED: ImportFile = { ...MONDAY_ADVANCED_FILE, lessons: MONDAY_ADVANCED_FILE.lessons.slice(0, 15) };
const MON = dayBit("mon");
const TUE = dayBit("tue");
const SUN = dayBit("sun");

/** The Library as it is on the live site: each Monday Advanced lesson titled after its MP3 file. */
const AUDIO_TITLES = [
  "Advanced-Business-Meetings-Formal",
  "Advanced-Culture-Differences",
  "Advanced-Data-and-Judgment",
  "Advanced-Debate-Environment",
  "Advanced-Decision-Making",
  "Advanced-Future-of-Leadership",
  "Advanced-Idioms-Success",
  "Advanced-IELTS-Writing-Speaking",
  "Advanced-Innovation-Management",
  "Advanced-Leadership-Communication",
  "Advanced-Organizational-Culture",
  "Advanced-Power-and-Influence",
  "Advanced-Resilience-at-Work",
  "Advanced-Strategy-and-Execution",
  "Advanced-Systems-Thinking",
];

function lesson(id: string, title: string, days: number, level: Level = "advanced", durationSec = 700): LibraryLesson {
  return { id, title, kind: "lesson", level, days, durationSec };
}

const LIBRARY: LibraryLesson[] = [
  ...AUDIO_TITLES.map((t, i) => lesson(`mon-${i}`, t, MON | (i % 2 ? TUE : 0))),
  // The same titles uploaded again for other weekdays (as in the real Library): never matched for Monday.
  ...AUDIO_TITLES.slice(0, 5).map((t, i) => lesson(`sun-${i}`, t, SUN)),
  // Same title, other level: never matched.
  lesson("int-1", "Intermediate-Decision-Making", MON, "intermediate"),
];

/** Every Monday lesson of the other levels, titled as in the live Library (checked 21 Dec 2026). */
const MONDAY_TITLES: Record<Exclude<Level, "advanced">, string[]> = {
  beginner: [
    "Beginner-After-Work", "Beginner-At-School", "Beginner-At-the-Office", "Beginner-At-the-Restaurant",
    "Beginner-At-Work-Simple", "Beginner-Coffee-and-Breakfast", "Beginner-Colors-Clothes-Shopping",
    "Beginner-Lunch-with-Friends", "Beginner-Monday-Morning", "Beginner-My-Boss-and-Team",
    "Beginner-My-Daily-Routine-Simple", "Beginner-My-Desk", "Beginner-Numbers-at-Work",
    "Beginner-Plan-for-Tomorrow", "Beginner-Weekend-Family",
  ],
  elementary: [
    "Elementary-After-Work", "Elementary-At-the-Hotel", "Elementary-At-the-Office", "Elementary-Busy-Schedule",
    "Elementary-Doctor-Pharmacy", "Elementary-Email-and-Messages", "Elementary-Exercise-after-Work",
    "Elementary-Jobs-Work", "Elementary-Lunch-Break", "Elementary-Meeting-New-People", "Elementary-Monday-Routine",
    "Elementary-Movies-Music", "Elementary-Planning-the-Week", "Elementary-Plans-Tomorrow",
    "Elementary-Solving-a-Problem",
  ],
  intermediate: [
    "Intermediate-Career-Goals", "Intermediate-Commuting", "Intermediate-Health-Habits",
    "Intermediate-Learning-from-Mistakes", "Intermediate-Monday-Motivation", "Intermediate-Money-Saving",
    "Intermediate-Opinions-News", "Intermediate-Priorities-and-Deadlines", "Intermediate-Productivity-Habits",
    "Intermediate-Team-Meetings", "Intermediate-Technology-Phones", "Intermediate-Travel-Problems",
    "Intermediate-Weekly-Planning", "Intermediate-Work-Life-Balance", "Intermediate-Workplace-Communication",
  ],
};

/** Every Tuesday lesson of every level, titled as in the live Library (checked 21 Dec 2026). */
const TUESDAY_TITLES: Record<Level, string[]> = {
  beginner: [
    "Beginner-At-the-Airport", "Beginner-At-the-Bookstore", "Beginner-At-the-Flower-Shop",
    "Beginner-At-the-Hair-Salon", "Beginner-At-the-Pet-Shop", "Beginner-Bus-and-Directions",
    "Beginner-Finding-Places", "Beginner-Fixing-Things-at-Home", "Beginner-Ice-Cream-and-Choices",
    "Beginner-Laundry-Day-at-Home", "Beginner-Packing-My-Suitcase", "Beginner-Riding-My-Bicycle",
    "Beginner-Running-Late", "Beginner-Taking-Photos-with-My-Phone", "Beginner-Walking-My-Dog",
  ],
  elementary: [
    "Elementary-At-the-Bank", "Elementary-At-the-Hair-Salon", "Elementary-At-the-Pharmacy",
    "Elementary-Birthday-Party", "Elementary-Calling-a-Plumber", "Elementary-Caring-for-a-Pet",
    "Elementary-Day-at-the-Beach", "Elementary-Helping-a-Friend-Move", "Elementary-Learning-English-Online",
    "Elementary-Making-Friends", "Elementary-Photography-Hobby", "Elementary-Renting-an-Apartment",
    "Elementary-Riding-a-Bicycle", "Elementary-Taking-the-Bus", "Elementary-Weekend-in-the-City",
  ],
  intermediate: [
    "Intermediate-Art-and-Museums", "Intermediate-Handling-Difficult-Customers", "Intermediate-Healthy-Lifestyle",
    "Intermediate-Job-Interview-Skills", "Intermediate-Money-and-Budgeting", "Intermediate-Music-and-Live-Concerts",
    "Intermediate-Online-Safety-and-Passwords", "Intermediate-Pets-and-Responsibility",
    "Intermediate-Public-Speaking-Confidence", "Intermediate-Remote-Work", "Intermediate-Renting-a-Home",
    "Intermediate-Study-Skills-and-Memory", "Intermediate-Technology-and-AI", "Intermediate-Travel-Stories",
    "Intermediate-Weather-Small-Talk",
  ],
  advanced: [
    "Advanced-Art-and-Cultural-Value", "Advanced-Climate-Adaptation", "Advanced-Diplomacy-and-Politics",
    "Advanced-Economics-News", "Advanced-Education-and-Meritocracy", "Advanced-Housing-and-the-City",
    "Advanced-Idioms-Emotions", "Advanced-Justice-and-Punishment", "Advanced-Language-and-Power",
    "Advanced-Leadership", "Advanced-Media-and-Truth", "Advanced-Money-and-Human-Behavior",
    "Advanced-Privacy-and-Surveillance", "Advanced-Public-Health-and-Trust", "Advanced-Science-and-Innovation",
  ],
};

/** Every Wednesday lesson of every level, titled as in the live Library (checked 21 Dec 2026). */
const WEDNESDAY_TITLES: Record<Level, string[]> = {
  beginner: [
    "Beginner-A-Car-Trip", "Beginner-At-the-Bank", "Beginner-At-the-Doctor-Simple", "Beginner-At-the-Library",
    "Beginner-At-the-Park", "Beginner-At-the-Post-Office", "Beginner-At-the-Supermarket", "Beginner-At-the-Zoo",
    "Beginner-Colors-Numbers-Practice", "Beginner-Cooking-Dinner-at-Home", "Beginner-Happy-Birthday-Party",
    "Beginner-Movies-at-Home", "Beginner-My-House-Rooms", "Beginner-My-Phone-and-Messages",
    "Beginner-Sports-and-Exercise",
  ],
  elementary: [
    "Elementary-At-the-Bakery", "Elementary-At-the-Hair-Salon", "Elementary-At-the-Post-Office",
    "Elementary-Caring-for-a-Dog", "Elementary-Cooking-at-Home", "Elementary-Drawing-and-Painting",
    "Elementary-Fixing-a-Bicycle", "Elementary-Homework-Help", "Elementary-Riding-the-Bus",
    "Elementary-School-Subjects", "Elementary-Shopping-for-Shoes", "Elementary-Sports-and-Exercise",
    "Elementary-Volunteering-Together", "Elementary-Weather-and-Seasons", "Elementary-Wednesday-Reset",
  ],
  intermediate: [
    "Intermediate-City-Parks-and-Green-Spaces", "Intermediate-Creative-Problem-Solving", "Intermediate-Friendship",
    "Intermediate-Job-Skills", "Intermediate-Midweek-Reset", "Intermediate-Movies-and-Series",
    "Intermediate-Neighbors-and-Community", "Intermediate-Online-Shopping-Wisely",
    "Intermediate-Public-Speaking-Confidence", "Intermediate-Reading-Habits", "Intermediate-Saving-Money-Goals",
    "Intermediate-Sleep-and-Energy", "Intermediate-Travel-by-Train", "Intermediate-Volunteering-in-Your-Community",
    "Intermediate-Weather-Changes",
  ],
  advanced: [
    "Advanced-Attention-Economy", "Advanced-Bioethics-and-Medicine", "Advanced-Conflict-Resolution",
    "Advanced-Critical-Thinking", "Advanced-Democracy-and-Institutions", "Advanced-Digital-Privacy-and-Surveillance",
    "Advanced-Environment-Solutions", "Advanced-Food-Systems-and-Sustainability", "Advanced-Global-Business",
    "Advanced-History-of-Science", "Advanced-Literature-and-Stories", "Advanced-Migration-and-Identity",
    "Advanced-Negotiation", "Advanced-Philosophy-of-Mind", "Advanced-Public-Speaking",
  ],
};

/** Titles of the real Sunday lessons: a Sunday decoy copy of another day's title would be a second Sunday lesson. */
const SUNDAY_REAL = new Set(
  readdirSync("data/transcripts")
    .filter((f) => f.startsWith("sunday-"))
    .flatMap((f) => {
      const file = JSON.parse(readFileSync(`data/transcripts/${f}`, "utf8")) as ImportFile;
      return file.lessons.map((l) => `${file.level}|${l.audio!.replace(/\.mp3$/, "")}`);
    }),
);
const sundayDecoy = (level: string, title: string) => !SUNDAY_REAL.has(`${level}|${title}`);

/** One Library with every level's Monday lessons, other weekdays' copies of the same titles, and Advanced. */
/** Week 1 Monday and Tuesday top-ups, titled after their MP3 files (23 Dec 2026). */
const TOP_UP_TITLES: [day: number, title: string][] = [
  [MON, "Beginner-Viral-A-Lemon-Tree-by-the-Bus-Stop"],
  [MON, "Beginner-Viral-The-Yellow-Kite-Over-the-Rodeo-Fence"],
  [MON, "Elementary-Viral-The-Kayak-That-Carried-the-Wedding-Cake"],
  [MON, "Elementary-Viral-The-Umbrella-Library-at-Eastern-Market"],
  [MON, "Intermediate-Viral-The-Doorman-Who-Memorized-a-Hundred-First-Names"],
  [MON, "Intermediate-Viral-The-Rainwater-Engineer-Who-Divided-the-Last-Barrel"],
  [MON, "Advanced-Viral-The-Stenographer-Who-Kept-the-Room-Honest"],
  [TUE, "Beginner-Viral-A-Blue-Umbrella-for-Mrs-Carter"],
  [TUE, "Elementary-Viral-The-Borrowed-Ladder-on-Maple-Street"],
];

const FULL_LIBRARY: LibraryLesson[] = [
  ...TOP_UP_TITLES.map(([day, t], i) => lesson(`top-${i}`, t, day, t.split("-")[0]!.toLowerCase() as Level)),
  ...LIBRARY,
  ...Object.entries(MONDAY_TITLES).flatMap(([level, titles]) => [
    ...titles.map((t, i) => lesson(`${level}-mon-${i}`, t, MON, level as Level, 460 + i * 20)),
    ...titles.filter((t) => sundayDecoy(level, t)).map((t, i) => lesson(`${level}-mon-sun-${i}`, t, SUN, level as Level)),
  ]),
  ...Object.entries(TUESDAY_TITLES).flatMap(([level, titles]) => [
    ...titles.map((t, i) => lesson(`${level}-tue-${i}`, t, TUE, level as Level, 680 + i * 6)),
    ...titles.filter((t) => sundayDecoy(level, t)).map((t, i) => lesson(`${level}-tue-sun-${i}`, t, SUN, level as Level)),
  ]),
  ...Object.entries(WEDNESDAY_TITLES).flatMap(([level, titles]) => [
    ...titles.map((t, i) => lesson(`${level}-wed-${i}`, t, dayBit("wed"), level as Level, 640 + i * 10)),
    ...titles.filter((t) => sundayDecoy(level, t)).map((t, i) => lesson(`${level}-wed-sun-${i}`, t, SUN, level as Level)),
  ]),
  // Thursday to Sunday: each lesson titled after the MP3 its script names (the files in the owner's lesson folders).
  ...readdirSync("data/transcripts")
    .filter((f) => /^(thursday|friday|saturday|sunday)-/.test(f))
    .flatMap((f) => {
      const file = JSON.parse(readFileSync(`data/transcripts/${f}`, "utf8")) as ImportFile;
      return file.lessons.map((l, i) =>
        lesson(`${file.level}-${file.weekday}-${i}`, l.audio!.replace(/\.mp3$/, ""), dayBit(file.weekday), file.level),
      );
    }),
];

const WEEKDAY_NAMES: Record<string, string> = {
  mon: "monday", tue: "tuesday", wed: "wednesday", thu: "thursday", fri: "friday", sat: "saturday", sun: "sunday",
};

/** Week 1's files (no "week-N-" in the name); later weeks have their own (CLAUDE.md §19). */
const ALL_FILES = readdirSync("data/transcripts")
  .filter((f) => f.endsWith(".json") && !/^(week|christmas|new-years)-/.test(f))
  .map((f) => ({ name: f, file: JSON.parse(readFileSync(`data/transcripts/${f}`, "utf8")) as ImportFile }));

describe("script files per week (CLAUDE.md §19)", () => {
  it("every prepared file is valid and says the same week as its name; the first 28 are Week 1", () => {
    const files = readImportFiles();
    expect(files.filter((f) => weekOfFile(f.file) === 1)).toHaveLength(28);
    expect(readImportFiles({ week: 1, level: "advanced", days: ["mon"] }).map((f) => f.name)).toEqual(["monday-advanced.json"]);
    expect(weekOfFileName("week-2-monday-beginner.json")).toBe(2);
    expect(weekOfFileName("monday-beginner.json")).toBe(1);
    expect(importFileErrors({ source: "x", level: "beginner", weekday: "mon", week: 5, lessons: [] })).toEqual(['unknown week "5"']);
  });
});

/** Later weeks' files, imported before the week starts. Top-ups: extra lessons per day (Beginner, Elementary, Intermediate, Advanced) that bring it to 180 minutes. */
const PREPARED: { week: 2 | 3; lessons: number; topUps: Record<string, number[]> }[] = [
  { week: 2, lessons: 563, topUps: { mon: [5, 4, 4, 4], tue: [6, 5, 5, 5], wed: [6, 5, 5, 4], thu: [6, 5, 5, 5], fri: [6, 5, 5, 5], sat: [6, 5, 5, 4], sun: [7, 6, 5, 5] } },
  { week: 3, lessons: 420, topUps: {} },
];

describe.each(PREPARED)("Week $week's scripts, prepared in advance", ({ week: WEEK, lessons: TOTAL, topUps: TOP_UPS }) => {
  const files = readdirSync("data/transcripts")
    .filter((f) => f.startsWith(`week-${WEEK}-`))
    .map((f) => ({ name: f, file: JSON.parse(readFileSync(`data/transcripts/${f}`, "utf8")) as ImportFile }));

  it("has 28 files, at least 15 lessons per day and level, no title twice", () => {
    expect(files.reduce((n, f) => n + f.file.lessons.length, 0)).toBe(TOTAL);
    expect(files.map((f) => f.name).sort()).toEqual(Object.values(WEEKDAY_NAMES).flatMap((d) => LEVELS.map((l) => `week-${WEEK}-${d}-${l}.json`)).sort());
    for (const { name, file } of files) {
      expect(importFileErrors(file)).toEqual([]);
      expect(name).toBe(`week-${WEEK}-${WEEKDAY_NAMES[file.weekday]}-${file.level}.json`);
      expect(file.week).toBe(WEEK);
      const n = 15 + (TOP_UPS[file.weekday]?.[LEVELS.indexOf(file.level)] ?? 0);
      expect(file.lessons).toHaveLength(n);
      expect(new Set(file.lessons.map((l) => l.pdfTitle)).size).toBe(n);
      expect(new Set(file.lessons.map((l) => l.audio)).size).toBe(n);
    }
  });

  it("every day and level has at least 180 minutes, and every lesson's sync is proven", () => {
    for (const { name, file } of files) {
      expect(file.lessons.reduce((n, l) => n + l.audioDurationSec!, 0), name).toBeGreaterThanOrEqual(180 * 60);
      for (const l of file.lessons) expect(syncProven(l, l.syncProof!.sha256), l.pdfTitle).toBe(true);
    }
  });

  it("every line is translated, and starts in order inside its audio", () => {
    // One assertion for all 40 000 lines: an expect() per check takes longer than the test limit.
    const problems: string[] = [];
    for (const l of files.flatMap((f) => f.file.lessons)) {
      expect(l.lines.length).toBeGreaterThan(40);
      for (const [i, line] of l.lines.entries()) {
        const bad =
          (!["Professor Denny", "Teacher Anna"].includes(line.speaker!) && "speaker") ||
          (line.pt.trim() === "" && "no Portuguese") ||
          (line.en.length > 12 && line.pt === line.en && "not translated") ||
          (/\[|SFX|englishradio|vercel\.app/.test(line.en) && "script notes left in") ||
          (!(line.startSec! > (l.lines[i - 1]?.startSec ?? -1)) && "start out of order");
        if (bad) problems.push(`${l.pdfTitle}, line ${i + 1}: ${bad}`);
      }
      expect(l.lines.at(-1)!.startSec!).toBeLessThan(l.audioDurationSec!);
    }
    expect(problems).toEqual([]);
  });

  it("matches each script to one lesson of its week only, keeps the measured times, and proves only the checked audio", () => {
    const library: LibraryLesson[] = files.flatMap(({ file }) =>
      file.lessons.flatMap((l, i) =>
        ([1, WEEK] as const).map((week) => ({ ...lesson(`w${week}-${file.weekday}-${file.level}-${i}`, l.audio!.replace(/\.mp3$/, ""), dayBit(file.weekday), file.level), week })),
      ),
    );
    const used = new Set<string>();
    for (const { file } of files) {
      for (const r of matchLessons(file, library)) {
        if (r.status !== "matched") throw new Error(`${r.lesson.pdfTitle}: ${r.status}`);
        expect(r.method).toBe("exact");
        expect(r.asset.week).toBe(WEEK);
        used.add(r.asset.id);
        const t = importedTranscript(file, r.lesson, r.lesson.audioDurationSec!);
        if (!t.ok) throw new Error(`${r.lesson.pdfTitle}: ${t.error}`);
        expect(t.estimated).toBe(0);
        expect(t.lines.map((x) => x.startSec)).toEqual(r.lesson.lines.map((x) => x.startSec));
        expect(syncProven(r.lesson, "0".repeat(64))).toBe(false);
        if (r.lesson.syncProof) expect(syncProven(r.lesson, r.lesson.syncProof.sha256)).toBe(true);
      }
    }
    expect(used.size).toBe(TOTAL);
  });
});

describe("SYNC PROVEN IN ADVANCE (permanent invariant, CLAUDE.md §19)", () => {
  const sha256 = "a".repeat(64);
  const runs = [[1, 3], [4.02, 6], [8, 9]] as const;
  const lesson = (starts: number[]): ImportLesson => ({
    pdfTitle: "T", audio: "T.mp3", audioDurationSec: 10,
    lines: starts.map((startSec, i) => ({ speaker: "Denny", en: `Line ${i}`, pt: `Linha ${i}`, pause: null, startSec })),
    syncProof: { sha256, ...checkSync(starts, runs) },
  });

  it("proves a lesson only when every line starts with its voice, on the very same file", () => {
    expect(syncProven(lesson([1.1, 4.1, 8.1]), sha256)).toBe(true);
    expect(syncProven(lesson([1.1, 4.1, 8.1]), "b".repeat(64))).toBe(false); // another recording was uploaded
    expect(syncProven(lesson([0.9, 4.1, 8.1]), sha256)).toBe(false); // lights before the voice
    expect(syncProven(lesson([1.1, 4.5, 8.1]), sha256)).toBe(false); // lights too late
  });

  it("no proof, a partial check or an unmeasured line is never proven", () => {
    const ok = lesson([1.1, 4.1, 8.1]);
    expect(syncProven({ ...ok, syncProof: undefined }, sha256)).toBe(false);
    expect(syncProven({ ...ok, syncProof: { ...ok.syncProof!, checkedLines: 2 } }, sha256)).toBe(false);
    expect(syncProven({ ...ok, lines: ok.lines.map((l, i) => (i ? l : { ...l, startSec: undefined })) }, sha256)).toBe(false);
    expect(syncProven({ ...ok, lines: [], syncProof: { sha256, ...checkSync([], runs) } }, sha256)).toBe(false);
  });
});

describe("the deploy import script", () => {
  it("loads under plain Node (type stripping only), as vercel-build runs it", () => {
    // Node refuses TS-only syntax such as constructor parameter properties or enums; that once broke the import.
    const urls = ["lib/transcript-import.ts", "lib/transcript-store.ts", "lib/weeks.ts"].map((f) => pathToFileURL(f).href);
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", urls.map((u) => `await import(${JSON.stringify(u)});`).join("")], {
      encoding: "utf8",
    });
    expect(r.stderr).not.toMatch(/ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX|SyntaxError/);
    expect(r.status).toBe(0);
  });
});

/** Week 1 lessons per file: 15, plus the top-ups of 23 and 25 Dec 2026 (added at the end). */
const WEEK_1_TOP_UPS: Record<string, number> = {
  "monday-beginner.json": 2, "monday-elementary.json": 2, "monday-intermediate.json": 2, "monday-advanced.json": 1,
  "tuesday-beginner.json": 1, "tuesday-elementary.json": 1, "friday-elementary.json": 1, "friday-intermediate.json": 1,
};
const lessonsIn = (name: string) => 15 + (WEEK_1_TOP_UPS[name] ?? 0);

describe("every import file in data/transcripts", () => {
  it("Week 1 top-ups are proven in sync on their own audio, and their days and levels reach 180 minutes", () => {
    for (const [name, n] of Object.entries(WEEK_1_TOP_UPS)) {
      const { file } = ALL_FILES.find((f) => f.name === name)!;
      expect(file.lessons.reduce((t, l) => t + l.audioDurationSec!, 0), name).toBeGreaterThanOrEqual(180 * 60);
      for (const l of file.lessons.slice(-n)) {
        expect(l.syncProof!.checkedLines).toBe(l.lines.length);
        expect(syncProven(l, l.syncProof!.sha256), l.pdfTitle).toBe(true);
        expect(syncProven(l, "0".repeat(64))).toBe(false);
      }
    }
  });

  it("has the four levels of every weekday: 28 files, 431 lessons, no title twice in a day and level", () => {
    const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
    const levels = ["advanced", "beginner", "elementary", "intermediate"];
    expect(ALL_FILES.map((f) => f.name).sort()).toEqual(days.flatMap((d) => levels.map((l) => `${d}-${l}.json`)).sort());
    expect(ALL_FILES.reduce((n, f) => n + f.file.lessons.length, 0)).toBe(431);
    for (const { name, file } of ALL_FILES) expect(new Set(file.lessons.map((l) => l.pdfTitle)).size).toBe(lessonsIn(name));
  });

  for (const { name, file } of ALL_FILES) {
    describe(name, () => {
      it("is valid: its level and weekday, all its lessons, every line with speaker, English and Portuguese", () => {
        expect(importFileErrors(file)).toEqual([]);
        expect(name).toBe(`${WEEKDAY_NAMES[file.weekday]}-${file.level}.json`);
        expect(file.lessons).toHaveLength(lessonsIn(name));
        for (const l of file.lessons) {
          expect(l.lines.length).toBeGreaterThan(40);
          for (const line of l.lines) {
            expect(["Professor Denny", "Teacher Anna"]).toContain(line.speaker);
            expect(line.en.trim()).not.toBe("");
            expect(line.pt.trim()).not.toBe("");
            // Really translated. Kept in English only: one-word quiz answers like "Odds.", answers to "Say it in English",
            // and place names the line before just taught ("Central Park").
            const prev = l.lines[l.lines.indexOf(line) - 1]?.en ?? "";
            const englishOnPurpose = !line.en.includes(" ") || /Say it in English/.test(prev) || prev.includes(line.en.replace(/\.$/, ""));
            if (!englishOnPurpose) expect(line.pt).not.toBe(line.en);
            expect(line.en).not.toMatch(/\[|Page \d|englishradio|vercel\.app/); // markers, page headers and footers stripped
          }
        }
      });

      it("has a start measured from the audio for every line, in order, inside the audio it was measured on", () => {
        for (const l of file.lessons) {
          expect(typeof l.audioDurationSec).toBe("number");
          expect(l.lines.every((x) => typeof x.startSec === "number")).toBe(true);
          const starts = l.lines.map((x) => x.startSec!);
          expect(starts[0]).toBeLessThan(2); // the intro starts the file
          for (let i = 1; i < starts.length; i++) expect(starts[i]).toBeGreaterThan(starts[i - 1]!);
          expect(starts.at(-1)).toBeLessThan(l.audioDurationSec!);
        }
      });

      it("keeps the repeat and quiz pauses from the PDF", () => {
        for (const [i, l] of file.lessons.entries()) {
          expect(l.lines.filter((x) => x.pause === "repeat").length).toBeGreaterThanOrEqual(10);
          expect(l.lines.filter((x) => x.pause === "answer").length).toBeGreaterThanOrEqual(i < 15 ? 3 : 1); // the top-ups have one quiz
        }
      });

      it("matches every script exactly to its own level's lessons of that weekday, and times each one inside its audio", () => {
        const results = matchLessons(file, FULL_LIBRARY);
        expect(results.map((r) => r.status)).toEqual(Array(lessonsIn(name)).fill("matched"));
        const ids = new Set<string>();
        for (const r of results) {
          if (r.status !== "matched") continue;
          expect(r.method).toBe("exact");
          expect(r.asset.level).toBe(file.level);
          expect(dayFits(r.asset, file.weekday)).toBe(true);
          ids.add(r.asset.id);
          // The Library's real audio length (recorded with the measured starts): every line gets its measured start.
          const duration = r.lesson.audioDurationSec!;
          const t = importedTranscript(file, r.lesson, duration);
          if (!t.ok) throw new Error(`${r.lesson.pdfTitle}: ${t.error}`);
          expect(t.lines).toHaveLength(r.lesson.lines.length);
          expect(t.estimated).toBe(0);
          expect(t.lines.map((x) => x.startSec)).toEqual(r.lesson.lines.map((x) => x.startSec));
          expect(t.lines.every((x) => x.pt && x.endSec > x.startSec && x.endSec <= duration + 0.01)).toBe(true); // ends are rounded to 0.01 s
          expect(t.lines.at(-1)!.endSec).toBeCloseTo(duration, 1);
        }
        expect(ids.size).toBe(lessonsIn(name));
      });
    });
  }
});

describe("matching scripts to Library lessons", () => {
  it("matches all 15 exactly by title, level and weekday, ignoring other weekdays' copies and other levels", () => {
    const results = matchLessons(MONDAY_ADVANCED, LIBRARY);
    expect(results.map((r) => r.status)).toEqual(Array(15).fill("matched"));
    for (const r of results) {
      if (r.status !== "matched") continue;
      expect(r.method).toBe("exact");
      expect(r.asset.id).toMatch(/^mon-/);
      expect(r.asset.level).toBe("advanced");
      expect(dayFits(r.asset, "mon")).toBe(true);
    }
    expect(new Set(results.map((r) => (r.status === "matched" ? r.asset.id : "")))).toHaveProperty("size", 15);
  });

  it("uses fuzzy matching for a slightly different title", () => {
    const lib = [lesson("a", "Advanced-Business-Meeting-Formals", MON), lesson("b", "Advanced-Systems-Thinking", MON)];
    const file: ImportFile = { ...MONDAY_ADVANCED, lessons: [{ ...MONDAY_ADVANCED.lessons[0]!, audio: null }] };
    const [r] = matchLessons(file, lib);
    expect(r?.status).toBe("matched");
    if (r?.status === "matched") {
      expect(r.method).toBe("fuzzy");
      expect(r.asset.id).toBe("a");
    }
    expect(titleScore("Formal Business Meetings", "Advanced-Business-Meetings-Formal")).toBe(1);
  });

  it("tells \"A Day at the Beach\" from \"Day at the Beach\" by their small words, and stays ambiguous when both are identical", () => {
    const script = { ...MONDAY_ADVANCED.lessons[0]!, pdfTitle: "A Day at the Beach", audio: null };
    const file: ImportFile = { ...MONDAY_ADVANCED, level: "elementary", lessons: [script] };
    const both = [lesson("a", "Elementary-Day-at-the-Beach", MON, "elementary"), lesson("b", "Elementary-A-Day-at-the-Beach", MON, "elementary")];
    const [r] = matchLessons(file, both);
    expect(r?.status === "matched" && r.method === "exact" && r.asset.id).toBe("b");
    const twins = [...both, lesson("c", "Elementary-A-Day-at-the-Beach", MON, "elementary")];
    expect(matchLessons(file, twins)[0]?.status).toBe("ambiguous");
  });

  it("reports two equally good Monday lessons as ambiguous and never picks one by itself", () => {
    const lib = [lesson("a", "Advanced-Business-Meetings-Formal", MON), lesson("b", "Advanced-Business-Meetings-Formal", MON | TUE)];
    const [r] = matchLessons({ ...MONDAY_ADVANCED, lessons: [MONDAY_ADVANCED.lessons[0]!] }, lib);
    expect(r?.status).toBe("ambiguous");
    // The owner's confirmation in the file decides it.
    const confirmed = matchLessons(
      { ...MONDAY_ADVANCED, confirmed: { "Formal Business Meetings": "Advanced-Business-Meetings-Formal" }, lessons: [MONDAY_ADVANCED.lessons[0]!] },
      [lib[0]!],
    );
    expect(confirmed[0]?.status).toBe("matched");
  });

  it("reports a title with no Monday lesson as unmatched, saying where the closest one airs", () => {
    const lib = [lesson("t", "Advanced-Systems-Thinking", TUE)];
    const r = matchLessons({ ...MONDAY_ADVANCED, lessons: [MONDAY_ADVANCED.lessons.at(-1)!] }, lib)[0];
    expect(r?.status).toBe("unmatched");
    if (r?.status === "unmatched") expect(r.reason).toMatch(/not a advanced lesson on mon/);
    const none = matchLessons({ ...MONDAY_ADVANCED, lessons: [MONDAY_ADVANCED.lessons.at(-1)!] }, [])[0];
    expect(none?.status).toBe("unmatched");
  });

  it("never matches another level's lesson, even with the same words", () => {
    const lib = [lesson("i", "Intermediate-Decision-Making", MON, "intermediate")];
    const r = matchLessons({ ...MONDAY_ADVANCED, lessons: MONDAY_ADVANCED.lessons.filter((l) => l.pdfTitle === "Decision Making") }, lib)[0];
    expect(r?.status).toBe("unmatched");
  });
});

describe("every matched lesson gets timed segments with translations", () => {
  const results = matchLessons(MONDAY_ADVANCED, LIBRARY);

  it("times every line inside the audio, in order, with speaker, English and Portuguese", () => {
    for (const r of results) {
      if (r.status !== "matched") throw new Error(`${r.lesson.pdfTitle} not matched`);
      const t = importedTranscript(MONDAY_ADVANCED, r.lesson, r.asset.durationSec);
      expect(t.ok).toBe(true);
      if (!t.ok) continue;
      expect(t.lines).toHaveLength(r.lesson.lines.length);
      expect(hasPortuguese(t.lines)).toBe(true);
      expect(t.estimated).toBe(t.lines.length);
      let prev = -1;
      for (const [i, line] of t.lines.entries()) {
        expect(line.startSec).toBeGreaterThan(prev);
        expect(line.endSec).toBeGreaterThan(line.startSec);
        expect(line.endSec).toBeLessThanOrEqual(r.asset.durationSec);
        expect(line.speaker).toBe(r.lesson.lines[i]!.speaker);
        expect(line.en).toBe(r.lesson.lines[i]!.en);
        expect(line.pt).toBe(r.lesson.lines[i]!.pt);
        prev = line.startSec;
      }
      expect(t.lines.at(-1)!.endSec).toBeCloseTo(r.asset.durationSec, 1);
    }
  });

  it("gives repeat lines their listener pause (longer than the same length of plain speech)", () => {
    const l = MONDAY_ADVANCED.lessons[0]!;
    const t = importedTranscript(MONDAY_ADVANCED, l, 600);
    if (!t.ok) throw new Error(t.error);
    const secPerChar = (i: number) => (t.lines[i]!.endSec - t.lines[i]!.startSec) / Math.max(12, l.lines[i]!.en.length);
    const repeat = l.lines.findIndex((x) => x.pause === "repeat");
    const plain = l.lines.findIndex((x) => x.pause === null);
    expect(secPerChar(repeat)).toBeGreaterThan(1.8 * secPerChar(plain));
  });

  it("stores script text that the Studio editor re-saves to exactly the same lines and version", () => {
    for (const l of MONDAY_ADVANCED.lessons) {
      for (const duration of [l.audioDurationSec!, 650]) {
        const t = importedTranscript(MONDAY_ADVANCED, l, duration);
        if (!t.ok) throw new Error(t.error);
        const again = prepareTranscript(t.source, duration);
        if (!again.ok) throw new Error(again.error);
        expect(again.lines).toEqual(t.lines);
        expect(transcriptVersion(again.lines)).toBe(transcriptVersion(t.lines));
        expect(t.source.startsWith("# Imported from MONDAY - ADVANCED.pdf")).toBe(true);
      }
    }
  });
});

describe("no playback regression", () => {
  it("attaching imported transcripts leaves the aired day exactly as it was", () => {
    const assets: AssetInfo[] = LIBRARY.slice(0, 3).map((a) => ({
      id: a.id,
      kind: "lesson",
      title: a.title,
      artist: null,
      durationSec: a.durationSec,
      level: "advanced",
      days: a.days,
      weight: 1,
    }));
    const bed: AssetInfo = { id: "bed", kind: "bed", title: "Bed", artist: null, durationSec: 60, level: null, weight: 1 };
    const hour3 = 3 * 3600; // an Advanced hour
    expect(levelAt(hour3)).toBe("advanced");
    const slots: PlannedSlot[] = assets.map((a, i) => ({ id: `p${i}`, kind: "lesson", assetId: a.id, startSec: hour3 + i * 700, durationSec: a.durationSec }));
    const day = buildDay(slots, new Map(assets.map((a) => [a.id, a])), bed, "mon");
    expect(day.filter((s) => s.kind === "lesson").map((s) => s.assetId)).toEqual(["mon-0", "mon-1", "mon-2"]);
    const before = JSON.stringify(day);
    const versions: Record<string, string> = {};
    for (const r of matchLessons(MONDAY_ADVANCED, LIBRARY)) {
      if (r.status !== "matched") continue;
      const t = importedTranscript(MONDAY_ADVANCED, r.lesson, r.asset.durationSec);
      if (t.ok) versions[r.asset.id] = transcriptVersion(t.lines);
    }
    const withTranscripts = attachTranscripts({ segments: day }, versions);
    expect(JSON.stringify(day)).toBe(before);
    expect(withTranscripts.segments).toBe(day);
    expect(Object.keys(withTranscripts.transcripts).sort()).toEqual(["mon-0", "mon-1", "mon-2"]);
  });
});

/** Speech runs measured from four live lessons' audio (lib/fixtures/voice-runs.json). */
const VOICE_RUNS = JSON.parse(readFileSync("lib/fixtures/voice-runs.json", "utf8")) as {
  lessons: Record<string, { file: string; runs: [number, number][] }>;
};

function lessonFor(title: string): { file: ImportFile; lesson: ImportFile["lessons"][number]; runs: [number, number][] } {
  const v = VOICE_RUNS.lessons[title]!;
  const file = JSON.parse(readFileSync(`data/transcripts/${v.file}`, "utf8")) as ImportFile;
  const lib = [lesson(title, title, dayBit(file.weekday), file.level)];
  const r = matchLessons(file, lib).find((x) => x.status === "matched");
  if (!r || r.status !== "matched") throw new Error(`${title} not found in ${v.file}`);
  return { file, lesson: r.lesson, runs: v.runs };
}

describe("EXACT TIMES FROM THE AUDIO (owner live check, 21 Dec 2026)", () => {
  const TITLES = ["Beginner-Weekend-Family", "Elementary-Monday-Routine", "Beginner-At-the-Airport", "Elementary-Day-at-the-Beach"];

  for (const title of TITLES) {
    it(`${title}: every line starts on a real voice start of its audio (within one 0.1 s step after it)`, () => {
      const { lesson: l, runs } = lessonFor(title);
      const onsets = runs.map((r) => r[0]);
      for (const line of l.lines) {
        const s = line.startSec!;
        const o = onsets.filter((x) => x <= s).at(-1)!;
        expect(s - o).toBeGreaterThanOrEqual(0.039); // never before the voice (one 40 ms frame after it)
        expect(s - o).toBeLessThanOrEqual(0.15); // and right after it starts
      }
    });

    it(`${title}: played through (start, middle, end), the highlighted line is the one being spoken, never early`, () => {
      const { file, lesson: l } = lessonFor(title);
      const t = importedTranscript(file, l, l.audioDurationSec!);
      if (!t.ok) throw new Error(t.error);
      const starts = t.lines.map((x) => x.startSec);
      const end = l.audioDurationSec!;
      const windows = [[0, 60], [end / 2 - 30, end / 2 + 30], [end - 60, end]] as const;
      for (const [from, to] of windows) {
        for (let pos = from; pos < to; pos += 0.1) {
          const shown = liveHighlightIndex(t.lines, pos, { exact: true });
          const speaking = starts.filter((s) => s <= pos).length - 1;
          expect(shown).toBe(speaking);
          if (shown >= 0) expect(starts[shown]!).toBeLessThanOrEqual(pos); // a line never lights before its voice
        }
      }
    });
  }

  it("reproduces the owner's live finding with the old estimates: Elementary-Monday-Routine 0:57–2:04 was a line behind", () => {
    const { file, lesson: l, runs } = lessonFor("Elementary-Monday-Routine");
    const est = importedTranscript(file, l, 650); // another length: measured starts unused, estimates as before
    if (!est.ok) throw new Error(est.error);
    expect(est.estimated).toBe(est.lines.length);
    const exact = importedTranscript(file, l, l.audioDurationSec!);
    if (!exact.ok) throw new Error(exact.error);
    const voice = { onsets: runs.map((r) => r[0]) };
    let wrong = 0, total = 0;
    for (let pos = 57; pos <= 124; pos += 0.2) {
      const truth = liveHighlightIndex(exact.lines, pos, { exact: true });
      if (liveHighlightIndex(est.lines, pos, { exact: false, voice }) !== truth) wrong++;
      total++;
    }
    expect(wrong / total).toBeGreaterThan(0.5); // the bug the owner heard
  });

  it("uses measured starts only on the audio they were measured on; a replaced file (other length) gets estimates", () => {
    const { file, lesson: l } = lessonFor("Beginner-Weekend-Family");
    expect(measuredTimesFit(l, l.audioDurationSec!)).toBe(true);
    expect(measuredTimesFit(l, l.audioDurationSec! + 0.8)).toBe(true);
    expect(measuredTimesFit(l, l.audioDurationSec! + 5)).toBe(false);
    const other = importedTranscript(file, l, l.audioDurationSec! + 5);
    if (!other.ok) throw new Error(other.error);
    expect(other.estimated).toBe(other.lines.length);
    expect(other.source).toContain("# Times are estimated");
  });

  it("recognises an untouched earlier import (re-timed on deploy) and never a Studio-edited one", () => {
    const { lesson: l } = lessonFor("Beginner-Weekend-Family");
    const old = importScriptText({ source: "MONDAY - BEGINNER.pdf" }, { ...l, lines: l.lines.map((x) => ({ speaker: x.speaker, en: x.en, pt: x.pt, pause: x.pause })) });
    expect(importScriptText({ source: "MONDAY - BEGINNER.pdf" }, l, { times: false })).toBe(old);
    expect(importScriptText({ source: "MONDAY - BEGINNER.pdf" }, l)).not.toBe(old);
    expect(importScriptText({ source: "MONDAY - BEGINNER.pdf" }, l)).toMatch(/^\[0:00\.\d\] Professor Denny: /m);
    const edited = old.replace("Hello, everyone.", "Hello, everybody.");
    expect(importScriptText({ source: "MONDAY - BEGINNER.pdf" }, l, { times: false })).not.toBe(edited);
  });

  it("refuses data files whose measured starts are partial or out of order", () => {
    const { file } = lessonFor("Beginner-Weekend-Family");
    const l = file.lessons[0]!;
    const partial = { ...file, lessons: [{ ...l, lines: l.lines.map((x, i) => (i === 3 ? { ...x, startSec: undefined } : x)) }] };
    expect(importFileErrors(partial as ImportFile).join()).toMatch(/some lines only/);
    const swapped = { ...file, lessons: [{ ...l, lines: l.lines.map((x, i) => (i === 3 ? { ...x, startSec: 0 } : x)) }] };
    expect(importFileErrors(swapped).join()).toMatch(/not after the line before/);
  });
});

describe("BROKEN LETTERS are corrected without touching anything else", () => {
  const good = ["# Imported from a.pdf: Parks", "[0:01.0] Teacher Anna: The café is open. | O café está aberto.", "[0:04.2] Teacher Anna: The café is open. | O café está aberto."].join("\n");
  const broken = good.replaceAll("The café", "The caf\uFFFD");

  it("restores the letters with the same times, and keeps the owner's edits on other lines", () => {
    expect(repairBrokenLetters(broken, good)).toBe(good);
    const edited = `${broken}\n[0:09.0] Professor Denny: My own line. | Minha linha.`;
    expect(repairBrokenLetters(edited, good)).toBe(`${good}\n[0:09.0] Professor Denny: My own line. | Minha linha.`);
  });

  it("does nothing when nothing is broken, or when the right line isn't certain", () => {
    expect(repairBrokenLetters(good, good)).toBeNull();
    expect(repairBrokenLetters(broken.replace("0:04.2", "0:05.0"), good)).toBeNull();
  });

  it("no script file has a broken letter", () => {
    const dir = join(process.cwd(), "data/transcripts");
    expect(readdirSync(dir).filter((n) => readFileSync(join(dir, n), "utf8").includes("\uFFFD"))).toEqual([]);
  });
});
