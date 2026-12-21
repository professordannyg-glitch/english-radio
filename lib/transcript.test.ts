import { describe, expect, it } from "vitest";
import { audioOffsetSec, dayClock, findSegmentIndex, type Segment } from "@/lib/scheduler";
import {
  attachTranscripts,
  defaultTranscriptMode,
  effectiveMode,
  formatScript,
  formatTime,
  hasPortuguese,
  initialTranscriptMode,
  lineIndexAt,
  lineTexts,
  liveAudioPosition,
  parseScript,
  parseTime,
  prepareTranscript,
  timeLines,
  transcriptVersion,
  transcriptWindow,
  type TranscriptLine,
} from "@/lib/transcript";

const EPOCH = Date.UTC(2026, 0, 1, 3); // midnight in São Paulo
const at = (dayIndex: number, secondsOfDay: number) => EPOCH + dayIndex * 86_400_000 + secondsOfDay * 1000;

function seg(id: string, assetId: string, startSec: number, durationSec: number, extra: Partial<Segment> = {}): Segment {
  return {
    id,
    kind: "lesson",
    assetId,
    title: id,
    artist: null,
    startSec,
    endSec: startSec + durationSec,
    durationSec,
    loop: false,
    healed: null,
    level: "beginner",
    ...extra,
  };
}

// A day: bed 0–100, lesson A 100–400 (300 s file), bed 400–86 400 (looping 60 s file).
const SEGMENTS: Segment[] = [
  seg("s0", "bed", 0, 100, { kind: "bed", loop: true, level: null }),
  seg("s1", "lessonA", 100, 300),
  seg("s2", "bed", 400, 86_000, { kind: "bed", loop: true, level: null }),
];
const AUDIO = { bed: { url: "b", durationSec: 60 }, lessonA: { url: "a", durationSec: 300 } };

const LINES: TranscriptLine[] = [
  { startSec: 0, endSec: 4, speaker: "Denny", en: "Welcome!", pt: "Bem-vindo!" },
  { startSec: 4, endSec: 10, speaker: "Denny", en: "Today: greetings.", pt: "Hoje: cumprimentos." },
  { startSec: 12, endSec: 20, speaker: "Anna", en: "Good morning!", pt: null },
];

describe("sync with the deterministic day clock", () => {
  it("gives every listener the same line at the same second", () => {
    const now = at(354, 110.5); // 10.5 s into lesson A
    const a = liveAudioPosition(SEGMENTS, AUDIO, now, EPOCH);
    const b = liveAudioPosition(SEGMENTS, AUDIO, now, EPOCH);
    expect(a).toEqual(b);
    expect(a?.segment.assetId).toBe("lessonA");
    expect(a?.offsetSec).toBeCloseTo(10.5);
    expect(lineIndexAt(LINES, a!.offsetSec)).toBe(1);
  });

  it("depends only on the clock: pause/resume and a reload land on the same line", () => {
    // A reload or resume is just a fresh call with the current time; nothing remembered from before matters.
    const beforePause = liveAudioPosition(SEGMENTS, AUDIO, at(354, 103), EPOCH)!;
    const afterResume = liveAudioPosition(SEGMENTS, AUDIO, at(354, 113), EPOCH)!;
    expect(lineIndexAt(LINES, beforePause.offsetSec)).toBe(0);
    expect(lineIndexAt(LINES, afterResume.offsetSec)).toBe(2); // 10 s later the transcript moved on, like the audio
    const reload = liveAudioPosition(SEGMENTS, AUDIO, at(354, 113), EPOCH)!;
    expect(reload).toEqual(afterResume);
  });

  it("matches the audio seek position the player uses (same function, same numbers)", () => {
    for (const s of [0, 37.25, 99.9, 100, 250.75, 399.99, 400, 5_000, 86_399.5]) {
      const now = at(12, s);
      const { secondsOfDay } = dayClock(now, EPOCH);
      const segment = SEGMENTS[findSegmentIndex(SEGMENTS, secondsOfDay)]!;
      const expected = audioOffsetSec(segment, secondsOfDay - segment.startSec, AUDIO[segment.assetId as keyof typeof AUDIO].durationSec);
      const live = liveAudioPosition(SEGMENTS, AUDIO, now, EPOCH)!;
      expect(live.segment.id).toBe(segment.id);
      expect(live.offsetSec).toBeCloseTo(expected, 9);
    }
  });

  it("wraps looping beds and is the same on every day at the same second", () => {
    const live = liveAudioPosition(SEGMENTS, AUDIO, at(1, 400 + 125), EPOCH)!;
    expect(live.offsetSec).toBeCloseTo(5);
    expect(liveAudioPosition(SEGMENTS, AUDIO, at(2, 110), EPOCH)!.offsetSec).toBeCloseTo(10);
  });

  it("uses the last started line through a pause in speech, and -1 before the first", () => {
    expect(lineIndexAt(LINES, -1)).toBe(-1);
    expect(lineIndexAt(LINES, 0)).toBe(0);
    expect(lineIndexAt(LINES, 11)).toBe(1); // gap 10–12 keeps line 1
    expect(lineIndexAt(LINES, 999)).toBe(2);
    expect(lineIndexAt([], 5)).toBe(-1);
  });

  it("gives previous, current and next lines for the preview", () => {
    expect(transcriptWindow(LINES, 5)).toMatchObject({ index: 1, prev: LINES[0], current: LINES[1], next: LINES[2] });
    expect(transcriptWindow(LINES, -3)).toMatchObject({ index: -1, prev: null, current: null, next: LINES[0] });
    expect(transcriptWindow(LINES, 50)).toMatchObject({ index: 2, prev: LINES[1], current: LINES[2], next: null });
  });
});

describe("language toggle", () => {
  it("defaults to the device language: Portuguese devices get English + Portuguese", () => {
    expect(defaultTranscriptMode("pt-BR")).toBe("en-pt");
    expect(defaultTranscriptMode("pt")).toBe("en-pt");
    expect(defaultTranscriptMode("PT-pt")).toBe("en-pt");
    expect(defaultTranscriptMode("en-US")).toBe("en");
    expect(defaultTranscriptMode("es-ES")).toBe("en");
    expect(defaultTranscriptMode("ptx")).toBe("en"); // not a Portuguese tag
    expect(defaultTranscriptMode(undefined)).toBe("en");
    expect(defaultTranscriptMode("")).toBe("en");
  });

  it("a saved choice wins over the device language; junk in storage is ignored", () => {
    expect(initialTranscriptMode("pt", "en-US")).toBe("pt");
    expect(initialTranscriptMode("en", "pt-BR")).toBe("en");
    expect(initialTranscriptMode("klingon", "pt-BR")).toBe("en-pt");
    expect(initialTranscriptMode(null, "en-GB")).toBe("en");
  });

  it("shows the stored lines for each mode, falling back to English on an untranslated line", () => {
    expect(lineTexts(LINES[0]!, "en")).toEqual({ primary: "Welcome!", secondary: null });
    expect(lineTexts(LINES[0]!, "en-pt")).toEqual({ primary: "Welcome!", secondary: "Bem-vindo!" });
    expect(lineTexts(LINES[0]!, "pt")).toEqual({ primary: "Bem-vindo!", secondary: null });
    expect(lineTexts(LINES[2]!, "pt")).toEqual({ primary: "Good morning!", secondary: null });
    expect(lineTexts(LINES[2]!, "en-pt")).toEqual({ primary: "Good morning!", secondary: null });
  });

  it("without any Portuguese lines only English is shown", () => {
    const englishOnly = LINES.map((l) => ({ ...l, pt: null }));
    expect(hasPortuguese(englishOnly)).toBe(false);
    expect(effectiveMode("pt", englishOnly)).toBe("en");
    expect(effectiveMode("en-pt", englishOnly)).toBe("en");
    expect(effectiveMode("pt", LINES)).toBe("pt");
    expect(hasPortuguese([{ pt: "   " }])).toBe(false);
  });
});

describe("missing transcript", () => {
  it("days without transcripts get an empty map and unchanged segments and audio (no playback change)", () => {
    const day = { dayIndex: 1, segments: SEGMENTS, audio: AUDIO };
    const out = attachTranscripts(day, {});
    expect(out.transcripts).toEqual({});
    expect(out.segments).toBe(SEGMENTS);
    expect(out.audio).toBe(AUDIO);
  });

  it("only assets airing that day are listed; others are ignored", () => {
    const out = attachTranscripts({ segments: SEGMENTS }, { lessonA: "v1", elsewhere: "v9" });
    expect(out.transcripts).toEqual({ lessonA: "v1" });
    expect(out.segments).toBe(SEGMENTS);
  });

  it("an empty transcript has no window", () => {
    expect(transcriptWindow([], 10)).toBeNull();
  });
});

describe("parsing a script", () => {
  it("reads timestamps, speakers and Portuguese (| or a PT: line)", () => {
    const r = parseScript(
      [
        "# Lesson 1",
        "[0:00 - 0:04] Denny: Welcome! | Bem-vindo!",
        "",
        "Denny: Today we practise greetings.",
        "PT: Hoje praticamos cumprimentos.",
        "[12.5] Good morning, how are you?",
        "[1:02:03,5-1:02:05] Anna: Fine.",
      ].join("\n"),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.lines).toEqual([
      { startSec: 0, endSec: 4, speaker: "Denny", en: "Welcome!", pt: "Bem-vindo!", sourceLine: 2 },
      { startSec: null, endSec: null, speaker: "Denny", en: "Today we practise greetings.", pt: "Hoje praticamos cumprimentos.", sourceLine: 4 },
      { startSec: 12.5, endSec: null, speaker: null, en: "Good morning, how are you?", pt: null, sourceLine: 6 },
      { startSec: 3723.5, endSec: 3725, speaker: "Anna", en: "Fine.", pt: null, sourceLine: 7 },
    ]);
  });

  it("reads JSON scripts", () => {
    const r = parseScript(JSON.stringify([{ start: "0:01", end: 3, speaker: "A", en: "Hi", pt: "Oi" }, { english: "Bye" }]));
    expect(r).toEqual({
      ok: true,
      lines: [
        { startSec: 1, endSec: 3, speaker: "A", en: "Hi", pt: "Oi", sourceLine: 1 },
        { startSec: null, endSec: null, speaker: null, en: "Bye", pt: null, sourceLine: 2 },
      ],
    });
  });

  it("refuses empty scripts, orphan PT lines, bad times and bad JSON", () => {
    expect(parseScript("   ").ok).toBe(false);
    expect(parseScript("# only a comment").ok).toBe(false);
    expect(parseScript("PT: Olá").ok).toBe(false);
    expect(parseScript("[1:75] Hello").ok).toBe(false);
    expect(parseScript('[{"en": "x",}]').ok).toBe(false);
    expect(parseScript('[{"pt": "só"}]').ok).toBe(false);
    expect(parseScript("x".repeat(200_001)).ok).toBe(false);
  });

  it("parses and formats times", () => {
    expect(parseTime("75")).toBe(75);
    expect(parseTime("1:15.5")).toBe(75.5);
    expect(parseTime("1:02:03")).toBe(3723);
    expect(parseTime("1:60")).toBeNull();
    expect(parseTime("abc")).toBeNull();
    expect(formatTime(75.5)).toBe("1:15.5");
    expect(formatTime(3723)).toBe("1:02:03");
    expect(formatTime(5)).toBe("0:05");
  });
});

describe("timing: exact where given, estimated from audio length elsewhere", () => {
  const draft = (en: string, startSec: number | null = null, endSec: number | null = null) => ({ startSec, endSec, speaker: null, en, pt: null, sourceLine: 1 });

  it("spreads untimed lines over the whole audio in proportion to their length", () => {
    const r = timeLines([draft("a".repeat(100)), draft("b".repeat(100)), draft("c".repeat(200))], 120);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.estimated).toBe(3);
    expect(r.lines.map((l) => [l.startSec, l.endSec])).toEqual([
      [0, 30],
      [30, 60],
      [60, 120],
    ]);
  });

  it("keeps exact timestamps and fills only the gaps between them", () => {
    const r = timeLines([draft("intro", 0, 5), draft("x".repeat(50)), draft("y".repeat(50)), draft("fixed", 25), draft("z".repeat(40))], 45);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.estimated).toBe(3);
    expect(r.lines.map((l) => [l.startSec, l.endSec])).toEqual([
      [0, 5],
      [5, 15],
      [15, 25],
      [25, 29.62], // "fixed" (weight 12) and the last line (40) share 25–45: 20 × 12 / 52
      [29.62, 45],
    ]);
  });

  it("lines start in order, never past the audio, and the whole result is contiguous enough to follow", () => {
    const r = prepareTranscript("Hello there.\nHow are you?\n[0:30] Fine thanks.\nBye!", 50);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (let i = 1; i < r.lines.length; i++) expect(r.lines[i]!.startSec).toBeGreaterThanOrEqual(r.lines[i - 1]!.endSec - 0.01);
    expect(r.lines.at(-1)!.endSec).toBe(50);
    expect(r.lines[2]!.startSec).toBe(30);
  });

  it("refuses times that go backwards, start after the audio ends, or end before they start", () => {
    expect(prepareTranscript("[0:10] a\n[0:05] b", 60).ok).toBe(false);
    expect(prepareTranscript("[2:00] a", 60).ok).toBe(false);
    expect(prepareTranscript("[0:10-0:05] a", 60).ok).toBe(false);
    expect(prepareTranscript("a", 0).ok).toBe(false);
  });

  it("writes times back into the script and reads them again unchanged", () => {
    const r = prepareTranscript("Denny: Hello! | Olá!\nAnna: Hi.", 20);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const text = formatScript(r.lines);
    expect(text.split("\n")[0]).toMatch(/^\[0:00 - 0:\d{2}(\.\d)?\] Denny: Hello! \| Olá!$/);
    const again = prepareTranscript(text, 20);
    expect(again.ok && again.estimated).toBe(0);
    expect(again.ok && again.lines.map((l) => [l.speaker, l.en, l.pt])).toEqual(r.lines.map((l) => [l.speaker, l.en, l.pt]));
  });

  it("versions change with the content and are deterministic", () => {
    expect(transcriptVersion(LINES)).toBe(transcriptVersion(structuredClone(LINES)));
    expect(transcriptVersion(LINES)).not.toBe(transcriptVersion([{ ...LINES[0]!, en: "Hi" }, ...LINES.slice(1)]));
  });
});
