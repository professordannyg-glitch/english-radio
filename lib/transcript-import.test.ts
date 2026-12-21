import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildDay, dayBit, dayFits, levelAt, type AssetInfo, type Level, type PlannedSlot } from "@/lib/scheduler";
import { attachTranscripts, hasPortuguese, prepareTranscript, transcriptVersion } from "@/lib/transcript";
import {
  importFileErrors,
  importScriptText,
  importedTranscript,
  matchLessons,
  titleScore,
  type ImportFile,
  type LibraryLesson,
} from "@/lib/transcript-import";

const MONDAY_ADVANCED = JSON.parse(readFileSync("data/transcripts/monday-advanced.json", "utf8")) as ImportFile;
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

describe("the Monday Advanced import file", () => {
  it("is valid: advanced, Monday, 15 lessons, every line with speaker, English and Portuguese", () => {
    expect(importFileErrors(MONDAY_ADVANCED)).toEqual([]);
    expect(MONDAY_ADVANCED.level).toBe("advanced");
    expect(MONDAY_ADVANCED.weekday).toBe("mon");
    expect(MONDAY_ADVANCED.lessons).toHaveLength(15);
    for (const l of MONDAY_ADVANCED.lessons) {
      expect(l.lines.length).toBeGreaterThan(40);
      for (const line of l.lines) {
        expect(["Professor Denny", "Teacher Anna"]).toContain(line.speaker);
        expect(line.en.trim()).not.toBe("");
        expect(line.pt.trim()).not.toBe("");
        expect(line.en).not.toMatch(/\[|Page \d|englishradio|vercel\.app/); // markers, page headers and footers stripped
      }
    }
  });

  it("keeps the repeat and quiz pauses from the PDF", () => {
    for (const l of MONDAY_ADVANCED.lessons) {
      expect(l.lines.filter((x) => x.pause === "repeat").length).toBeGreaterThanOrEqual(10);
      expect(l.lines.filter((x) => x.pause === "answer").length).toBeGreaterThanOrEqual(5);
    }
  });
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
      const t = importedTranscript(MONDAY_ADVANCED, l, 650);
      const again = prepareTranscript(importScriptText(MONDAY_ADVANCED, l), 650);
      if (!t.ok || !again.ok) throw new Error("not ok");
      expect(again.lines).toEqual(t.lines);
      expect(transcriptVersion(again.lines)).toBe(transcriptVersion(t.lines));
      expect(t.source.startsWith("# Imported from MONDAY - ADVANCED.pdf")).toBe(true);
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
