import { deflateSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PdfError, pdfLines } from "@/lib/pdf-text";
import { ALL_DAYS, LEVELS, WEEKDAYS, dayBit, type AssetInfo } from "@/lib/scheduler";
import { splitScripts, type ScriptLesson } from "@/lib/script-split";
import { lookupTexts, memoryKey, sentencesOf, teachingParts, tidyTranslation, translateLine, translationMemory } from "@/lib/script-translate";
import { doubtRows, retimeScript, scriptOffset } from "@/lib/sync-approval";
import { importScriptText, importedTranscript, type ImportFile, type ImportLesson, type LibraryLesson } from "@/lib/transcript-import";
import { heardPosition, lineIndexAt, prepareTranscript } from "@/lib/transcript";
import { alignRuns, loudness, spokenLength, voiceRuns, type AlignLine, type VoiceRun } from "@/lib/voice-align";
import { BANDS, soundFrames } from "@/lib/voice-id";
import { SKIP, cellCounts, lessonOptions, lessonsWithoutScript, matchScripts, openQuestions, readinessAfter, uniqueScripts } from "@/lib/week-import";
import { weekReadiness, type TranscriptFacts } from "@/lib/weeks";

// ---------------------------------------------------------------------------
// A small script PDF in the layout of the station's own ones (made here; no real, paid script is copied)
// ---------------------------------------------------------------------------

type Printed = [size: number, text: string];

function pdf(pages: Printed[][], trailer = ""): Uint8Array {
  const objects: Buffer[] = [];
  const add = (body: string | Buffer) => objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, "latin1"));
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Kids [${pages.map((_p, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  pages.forEach((lines, i) => {
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    const text = lines.map(([size, t], k) => `BT /F1 ${size} Tf 1 0 0 1 50 ${750 - k * 24} Tm (${t.replace(/[\\()]/g, "\\$&")}) Tj ET`).join("\n");
    const packed = deflateSync(Buffer.from(text, "latin1"));
    add(Buffer.concat([Buffer.from(`<< /Length ${packed.length} /Filter /FlateDecode >>\nstream\n`), packed, Buffer.from("\nendstream")]));
  });
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [];
  let at = parts[0]!.length;
  objects.forEach((o, i) => {
    const whole = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from("\nendobj\n")]);
    offsets.push(at);
    at += whole.length;
    parts.push(whole);
  });
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailer}>>\nstartxref\n${at}\n%%EOF`));
  return new Uint8Array(Buffer.concat(parts));
}

const page = (title: string, level: string, day: string, week = 3): Printed[] => [
  [11, "Professor Denny English Radio"],
  [22, title],
  [11, `${level} \x95 Week ${week} ${day} Viral Audio Drama \x95 SFX/BGM edition \x95 Complete audio script`],
  [9.5, "[BGM: soft piano fades in]"],
  [10.5, "Professor Denny: Good morning, friends. Today we go to"],
  [10.5, "the market."],
  [9.5, "[SFX: a door opens]"],
  [10.5, "Teacher Anna: Repeat after me: I like apples."],
  [9.5, "[pause to repeat]"],
  [10.5, "Professor Denny: What does she like?"],
  [9.5, "[pause to answer]"],
  [10.5, "Teacher Anna: The answer is: apples."],
  [10.5, "Thank you for learning with Professor Denny English Radio. Listen free, 24 hours a day."],
  [8, "Professor Denny English Radio - englishradio247.com - Complete Audio Script (SFX/BGM edition) 1"],
];

describe("PDF IMPORT", () => {
  it("reads a week's PDF and splits it into lessons with level, day, week, speakers and pauses", async () => {
    const { lessons, warnings } = splitScripts(await pdfLines(pdf([page("The Apple Seller", "Beginner (A1)", "Monday"), page("The Night Train", "Advanced (C1-C2)", "Friday")])));
    expect(warnings).toEqual([]);
    expect(lessons.map((l) => [l.title, l.level, l.weekday, l.week])).toEqual([
      ["The Apple Seller", "beginner", "mon", 3],
      ["The Night Train", "advanced", "fri", 3],
    ]);
    expect(lessons[0]!.lines.map((l) => [l.speaker, l.en, l.pause])).toEqual([
      ["Professor Denny", "Good morning, friends. Today we go to the market.", null],
      ["Teacher Anna", "Repeat after me: I like apples.", "repeat"],
      ["Professor Denny", "What does she like?", "answer"],
      ["Teacher Anna", "The answer is: apples.", null],
    ]);
  });

  it("explains what is wrong with a file that isn't a readable script PDF", async () => {
    await expect(pdfLines(new TextEncoder().encode("hello"))).rejects.toBeInstanceOf(PdfError);
    await expect(pdfLines(pdf([page("X", "Beginner (A1)", "Monday")], "/Encrypt 9 0 R "))).rejects.toThrow(/password/i);
    await expect(pdfLines(pdf([[]]))).rejects.toBeInstanceOf(PdfError); // a scan: pages without text
  });
});

// ---------------------------------------------------------------------------

const script = (title: string, o: Partial<ScriptLesson> = {}): ScriptLesson => ({
  title, level: "beginner", weekday: "mon", week: 3, audio: null, page: 1,
  lines: [{ speaker: "Teacher Anna", en: `${title}.`, pause: null, cue: false }], ...o,
});
const lesson = (id: string, title: string, o: Partial<LibraryLesson> = {}): LibraryLesson => ({ id, title, kind: "lesson", level: "beginner", days: dayBit("mon"), week: 3, durationSec: 720, ...o });

describe("MATCHING: same title, level, day and week, never a guess", () => {
  it("matches the exact title in the chosen week only", () => {
    const library = [lesson("w1", "Beginner-The-Apple-Seller", { week: 1 }), lesson("w3", "Beginner-The-Apple-Seller"), lesson("adv", "The Apple Seller", { level: "advanced" }), lesson("tue", "The Apple Seller", { days: dayBit("tue") })];
    const [row] = matchScripts([script("The Apple Seller")], library, 3);
    expect(row).toMatchObject({ status: "matched", assetId: "w3" });
  });

  it("asks when two lessons fit, and when the title is only similar; nothing may be saved until every question is answered", () => {
    const library = [lesson("a", "The Apple Seller"), lesson("b", "Beginner-The-Apple-Seller"), lesson("c", "The Kind Old Train Driver")];
    const scripts = [script("The Apple Seller"), script("The Kind Train Driver")];
    const rows = matchScripts(scripts, library, 3);
    expect(rows.map((r) => [r.status, r.assetId])).toEqual([["choose", null], ["choose", null]]);
    expect(rows[0]!.candidates.map((c) => c.id).sort()).toEqual(["a", "b"]);
    expect(openQuestions(rows)).toBe(2);
    expect(lessonOptions(rows[1]!, library, 3)[0]!.id).toBe("c");
    const answered = matchScripts(scripts, library, 3, { [rows[0]!.key]: "b", [rows[1]!.key]: SKIP });
    expect(answered.map((r) => [r.status, r.assetId])).toEqual([["matched", "b"], ["skipped", null]]);
    expect(openQuestions(answered)).toBe(0);
  });

  it("reports a missing title, refuses a PDF of another week, and a choice from another level or week", () => {
    const library = [lesson("a", "Something Else Entirely"), lesson("x", "The Apple Seller", { week: 2 })];
    const rows = matchScripts([script("The Apple Seller"), script("The Old Clock", { week: 2 })], library, 3);
    expect(rows.map((r) => r.status)).toEqual(["missing", "other-week"]);
    expect(rows[1]!.reason).toContain("Week 2");
    expect(matchScripts([script("The Apple Seller")], library, 3, { [rows[0]!.key]: "x" })[0]!.status).toBe("missing");
    expect(lessonsWithoutScript(rows, library, 3, new Map()).map((l) => l.id)).toEqual(["a"]);
  });

  it("never gives one lesson two scripts, and counts the same script in two PDFs once", () => {
    const library = [lesson("a", "The Apple Seller"), lesson("b", "The Pear Seller")];
    const other = script("The Pear Seller");
    const rows = matchScripts([script("The Apple Seller"), other], library, 3, { "mon|beginner|The Pear Seller": "a" });
    expect(rows.map((r) => r.status)).toEqual(["choose", "choose"]);
    expect(uniqueScripts([other, structuredClone(other)])).toHaveLength(1);
    expect(cellCounts(matchScripts([script("The Apple Seller"), other], library, 3), "mon", "beginner")).toEqual({ found: 2, matched: 2 });
  });

  it("without a day in the PDF: matched when one lesson of the week has the title, a question when several have it", () => {
    const one = [lesson("a", "The Apple Seller", { days: dayBit("thu") })];
    expect(matchScripts([script("The Apple Seller", { weekday: null })], one, 3)[0]).toMatchObject({ status: "matched", assetId: "a" });
    const two = [...one, lesson("b", "The Apple Seller", { days: dayBit("fri") })];
    expect(matchScripts([script("The Apple Seller", { weekday: null })], two, 3)[0]!.status).toBe("choose");
  });
});

describe("TRANSLATION: free, finished sentences first", () => {
  const memory = translationMemory([
    { en: "Good morning, everyone. This is our radio.", pt: "Bom dia, pessoal. Esta é a nossa rádio." },
    { en: "Bye-bye, everyone. Keep going!", pt: "Tchau!" }, // sentences don't line up: only the whole line is reused
  ]);
  const asked: string[] = [];
  const fake = async (t: string) => {
    asked.push(t);
    return `«${t}»`;
  };

  it("reuses stored lines and sentences and translates only what is new", async () => {
    asked.length = 0;
    expect(await translateLine("Good morning, everyone. This is our radio.", memory, fake)).toEqual({ pt: "Bom dia, pessoal. Esta é a nossa rádio.", machine: false });
    expect(await translateLine("Good morning, everyone. The bus is late. It rains.", memory, fake)).toEqual({ pt: "Bom dia, pessoal. «The bus is late. It rains.»", machine: true });
    expect(await translateLine("Keep going!", memory, fake)).toMatchObject({ machine: true });
    expect(asked).toEqual(["The bus is late. It rains.", "Keep going!"]);
  });

  it("keeps the English that is being taught", async () => {
    expect((await translateLine("Word 3: kite. a toy that flies", memory, fake)).pt).toBe("Palavra 3: kite. «A toy that flies»");
    expect((await translateLine("In Texas, people say: y'all. you all Use it when talking to a group.", memory, fake)).pt).toBe("«In Texas, people say:» \"y'all\". «You all. Use it when talking to a group.»");
    expect((await translateLine("The answer is: apples.", memory, fake)).pt).toBe('A resposta é: "apples."');
    expect(teachingParts("I like apples.")).toEqual([{ en: "I like apples." }]);
  });

  it("keeps the names, never leaves the script's own separator, and an empty answer is an error", async () => {
    expect(tidyTranslation("With Teacher Anna.", "Com a professora Ana | sempre .")).toBe("Com Teacher Anna / sempre.");
    expect(tidyTranslation("Professor Denny English Radio is free.", "A Rádio Inglesa do Professor Denny é grátis.")).toBe("A Professor Denny English Radio é grátis.");
    await expect(translateLine("New words.", memory, async () => " ")).rejects.toThrow(/No translation/);
  });

  it("splits sentences without breaking names, and looks up the same texts it will ask for", () => {
    expect(sentencesOf("Mrs. Carter came from Washington, D.C. yesterday. \"Hello!\" she said... Then she left.")).toEqual(["Mrs. Carter came from Washington, D.C. yesterday.", '"Hello!" she said...', "Then she left."]);
    const texts = lookupTexts(["Word 3: kite. a toy. It flies."]);
    expect(texts.has("A toy.") && texts.has("It flies.")).toBe(true);
    const keys = new Set([...Array(20_000).keys()].map((n) => memoryKey(`Sentence number ${n}.`)));
    expect(keys.size).toBe(20_000);
    expect(Math.max(...[...keys].map((k) => k.length))).toBeLessThanOrEqual(12);
  });
});

// ---------------------------------------------------------------------------

/** Loudness and sound colour that go with a list of runs. */
function sound(runs: readonly VoiceRun[]) {
  const end = runs[runs.length - 1]!.end + 2;
  const e = new Float32Array(Math.ceil(end * 100)).fill(60);
  for (const r of runs) e.fill(r.peak, Math.round(r.start * 100), Math.round(r.end * 100));
  return { e, frames: new Float32Array(Math.ceil(end * 50) * BANDS) };
}
const say = (speaker: string, en: string, pause: AlignLine["pause"] = null): AlignLine => ({ speaker, en, pause });
const DENNY: VoiceRun["who"] = [0.97, 0.02, 0.01];
const ANNA: VoiceRun["who"] = [0.02, 0.97, 0.01];
const NOISE: VoiceRun["who"] = [0.02, 0.02, 0.96];

describe("TIMING FROM THE AUDIO", () => {
  const lines = [
    say("Professor Denny", "Good morning, friends. Today we go to the market together."),
    say("Teacher Anna", "Repeat after me: I like red apples and green pears.", "repeat"),
    say("Professor Denny", "What does the woman like to buy at the market?", "answer"),
    say("Teacher Anna", "The answer is: red apples and green pears."),
    say("Professor Denny", "Very good. See you tomorrow at the same time."),
  ];
  /** The lesson as recorded: 0.7 s between lines, long pauses, and an effect before line 4. */
  const record = () => {
    const runs: VoiceRun[] = [];
    const starts: number[] = [];
    let at = 1;
    lines.forEach((l, i) => {
      if (i === 3) {
        runs.push({ start: at, end: at + 1.1, peak: 5000, who: NOISE });
        at += 1.8;
      }
      starts.push(at);
      runs.push({ start: at, end: at + spokenLength(l), peak: 6000, who: l.speaker === "Teacher Anna" ? ANNA : DENNY });
      at += spokenLength(l) + (l.pause === "repeat" ? 4 : l.pause === "answer" ? 6 : 0.7);
    });
    return { runs, starts };
  };

  it("finds every line through repeat pauses, quiz pauses, silence and a sound effect; never before its voice", () => {
    const { runs, starts } = record();
    const { e, frames } = sound(runs);
    const got = alignRuns(lines, runs, e, frames)!;
    got.lines.forEach((l, i) => {
      expect(l.startSec).toBeGreaterThanOrEqual(starts[i]!);
      expect(l.startSec - starts[i]!).toBeLessThanOrEqual(0.2);
    });
  });

  it("flags a line whose sound doesn't fit, and offers the other moments", () => {
    const { runs } = record();
    runs.splice(1, 0, { start: runs[0]!.end + 0.5, end: runs[0]!.end + 1.4, peak: 6000, who: ANNA }); // words that aren't in the script
    for (const r of runs.slice(2)) { r.start += 1.6; r.end += 1.6; }
    const { e, frames } = sound(runs);
    const got = alignRuns(lines, runs, e, frames)!;
    const flagged = got.lines.filter((l) => l.doubts.length);
    expect(flagged.length).toBeGreaterThan(0);
    expect(flagged.some((l) => l.options.length > 0)).toBe(true);
  });

  it("gives up instead of inventing times when the audio has fewer sounds than the script has lines", () => {
    const { runs } = record();
    const { e, frames } = sound(runs);
    expect(alignRuns(lines, runs.slice(0, 2), e, frames)).toBeNull();
  });

  it("hears where sound starts and stops in raw audio", () => {
    const x = new Int16Array(16_000 * 6);
    for (const [from, to] of [[1, 2], [3, 4.5]] as const) for (let i = from * 16_000; i < to * 16_000; i++) x[i] = 8000 * Math.sin((2 * Math.PI * 220 * i) / 16_000);
    const runs = voiceRuns(loudness(x), soundFrames(x));
    expect(runs).toHaveLength(2);
    expect(Math.abs(runs[0]!.start - 1)).toBeLessThan(0.05);
    expect(Math.abs(runs[1]!.start - 3)).toBeLessThan(0.05);
  });

  it("agrees with the proven times of four real Week 2 lessons (sounds measured in their MP3s)", () => {
    const fixtures = JSON.parse(readFileSync(join(__dirname, "fixtures/align-runs.json"), "utf8")) as { file: string; audio: string; runs: [number, number, number, number, number, number][] }[];
    let right = 0;
    let all = 0;
    for (const f of fixtures) {
      const file = JSON.parse(readFileSync(join(process.cwd(), "data/transcripts", f.file), "utf8")) as ImportFile;
      const proven = file.lessons.find((l) => l.audio === f.audio)!;
      const runs = f.runs.map(([start, end, peak, ...who]): VoiceRun => ({ start, end, peak, who }));
      const { e, frames } = sound(runs);
      const got = alignRuns(proven.lines, runs, e, frames)!;
      got.lines.forEach((l, i) => {
        all++;
        if (Math.abs(l.startSec - proven.lines[i]!.startSec!) <= 0.25) right++;
      });
    }
    expect(all).toBeGreaterThan(200);
    expect(right / all).toBeGreaterThan(0.97);
  });
});

// ---------------------------------------------------------------------------

describe("READY / NOT READY after an import (180-minute rule)", () => {
  const asset = (id: string, kind: AssetInfo["kind"], o: Partial<AssetInfo> = {}): AssetInfo => ({ id, kind, title: id, artist: null, durationSec: 20, weight: 1, level: null, days: ALL_DAYS, week: 3, ...o });
  const week = (minutes: number) => [
    asset("id", "station_id"), asset("phrase", "phrase"), asset("bed", "music_bed"),
    ...WEEKDAYS.flatMap((d) => LEVELS.flatMap((level) => Array.from({ length: 15 }, (_, i) => asset(`${d}-${level}-${i}`, "lesson", { level, days: dayBit(d), durationSec: (minutes * 60) / 15 })))),
  ];
  const ids = (assets: AssetInfo[]) => assets.filter((a) => a.kind === "lesson").map((a) => a.id);

  it("180 minutes everywhere: Not Ready before, Ready once every lesson is imported and approved", () => {
    const assets = week(180);
    expect(weekReadiness(3, assets, new Map()).ready).toBe(false);
    expect(readinessAfter(3, assets, new Map(), ids(assets)).ready).toBe(true);
    expect(readinessAfter(3, assets, new Map(), ids(assets).slice(1)).ready).toBe(false);
  });

  it("179 minutes is Not Ready, whatever is imported", () => {
    const assets = week(179);
    const after = readinessAfter(3, assets, new Map(), ids(assets));
    expect(after.ready).toBe(false);
    expect(after.cells[0]!.missing.join()).toContain("min missing");
  });

  it("an imported transcript that isn't approved keeps the week Not Ready", () => {
    const assets = week(180);
    const facts = new Map<string, TranscriptFacts>(ids(assets).map((id) => [id, { portuguese: true, proven: true }]));
    expect(weekReadiness(3, assets, facts).ready).toBe(true);
    facts.set("mon-beginner-0", { portuguese: true, proven: false });
    expect(weekReadiness(3, assets, facts)).toMatchObject({ ready: false, notProven: 1 });
  });
});

describe("PREVIEW: trying an offset, correcting a line, approving", () => {
  const made: ImportLesson = {
    pdfTitle: "The Apple Seller", audio: null, audioDurationSec: 60,
    lines: [
      { speaker: "Professor Denny", en: "Good morning.", pt: "Bom dia.", pause: null, startSec: 1.2 },
      { speaker: "Teacher Anna", en: "I like apples.", pt: "Eu gosto de maçãs.", pause: "repeat", startSec: 3.4 },
      { speaker: "Professor Denny", en: "Goodbye.", pt: "Tchau.", pause: null, startSec: 9.1 },
    ],
  };
  const source = importScriptText({ source: "week3.pdf" }, made);
  const starts = (text: string) => {
    const p = prepareTranscript(text, 60);
    if (!p.ok) throw new Error(p.error);
    expect(p.estimated).toBe(0);
    return p.lines.map((l) => l.startSec);
  };

  it("an import is stored with exactly the measured times and its Portuguese", () => {
    const t = importedTranscript({ source: "week3.pdf" }, made, 60);
    expect(t.ok && t.lines.map((l) => [l.startSec, l.pt])).toEqual([[1.2, "Bom dia."], [3.4, "Eu gosto de maçãs."], [9.1, "Tchau."]]);
  });

  it("what the preview shows while trying an offset is what approving saves", () => {
    for (const moveSec of [0.6, -0.5]) {
      const next = retimeScript(source, { moveSec });
      if (!next.ok) throw new Error(next.error);
      const saved = prepareTranscript(next.source, 60);
      const before = prepareTranscript(source, 60);
      if (!saved.ok || !before.ok) throw new Error("not prepared");
      for (let at = 0.05; at < 12; at += 0.1) {
        const trying = heardPosition({ clockOffsetSec: at - moveSec, audioOffsetSec: at - moveSec, playing: true }).offsetSec;
        expect(lineIndexAt(before.lines, trying)).toBe(lineIndexAt(saved.lines, at));
      }
    }
  });

  it("offsets add up, go away at zero, and stay within ten seconds", () => {
    const once = retimeScript(source, { moveSec: 0.6 });
    const twice = retimeScript(once.ok ? once.source : "", { moveSec: 0.3 });
    expect(twice.ok && scriptOffset(twice.source)).toBe(0.9);
    const back = retimeScript(twice.ok ? twice.source : "", { moveSec: -0.9 });
    expect(back.ok && back.source).toBe(source);
    expect(retimeScript(source, { moveSec: 11 }).ok).toBe(false);
  });

  it("picks another start for one line only, also in a script that already has an offset", () => {
    const one = retimeScript(source, { line: { index: 1, startSec: 4.1 } });
    expect(one.ok && starts(one.source)).toEqual([1.2, 4.1, 9.1]);
    const shifted = retimeScript(source, { moveSec: 0.5 });
    const both = retimeScript(shifted.ok ? shifted.source : "", { line: { index: 1, startSec: 4.1 } });
    expect(both.ok && starts(both.source)).toEqual([1.7, 4.1, 9.6]);
    expect(retimeScript(source, { line: { index: 9, startSec: 4 } }).ok).toBe(false);
  });

  it("a start after the next line is refused when the script is prepared", () => {
    const wrong = retimeScript(source, { line: { index: 1, startSec: 20 } });
    expect(wrong.ok && prepareTranscript(wrong.source, 60).ok).toBe(false);
  });

  it("lists the lines to check with their text and time", () => {
    expect(doubtRows([{ startSec: 1, en: "A" }, { startSec: 2, en: "B" }], [{ line: 1, why: "short", options: [2.5] }, { line: 7, why: "gone" }])).toEqual([{ line: 1, startSec: 2, en: "B", why: "short", options: [2.5] }]);
  });
});
