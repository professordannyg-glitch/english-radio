import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { muteMp3 } from "@/lib/mp3-mute";
import { cleanPathname, readSpokenNames, sha256, withoutSpokenNames } from "@/lib/spoken-names";
import { startsSpeakerBlock } from "@/lib/transcript";

interface File { lessons: { pdfTitle: string; audio: string | null; syncProof?: { sha256: string }; lines: { speaker: string; en: string; startSec?: number }[] }[] }
const DIR = "data/transcripts";
const files = fs.readdirSync(DIR).map((f) => JSON.parse(fs.readFileSync(`${DIR}/${f}`, "utf8")) as File);
const lessons = files.flatMap((f) => f.lessons);

describe("SPEAKER NAMES IN THE TRANSCRIPT: only when the speaker changes (owner rule, 29 Dec 2026)", () => {
  it("shows one name per block, never the same one twice in a row, in every script of every week and special", () => {
    expect(lessons.length).toBeGreaterThan(2000);
    let lines = 0, names = 0;
    for (const l of lessons) {
      const shown = l.lines.filter((_, i) => startsSpeakerBlock(l.lines, i)).map((x) => x.speaker);
      for (let i = 1; i < shown.length; i++) expect(shown[i], l.pdfTitle).not.toBe(shown[i - 1]);
      const changes = l.lines.filter((x, i) => i === 0 || x.speaker !== l.lines[i - 1]!.speaker).length;
      expect(shown.length, l.pdfTitle).toBe(changes);
      lines += l.lines.length;
      names += shown.length;
    }
    console.log(`names shown: ${names} for ${lines} lines`);
  });

  it("ignores letter case and spaces, and lines without a speaker", () => {
    const of = (...s: (string | null)[]) => s.map((speaker) => ({ speaker }));
    const flags = (l: { speaker: string | null }[]) => l.map((_, i) => startsSpeakerBlock(l, i));
    expect(flags(of("Teacher Anna", " teacher anna", null, "Teacher Anna", "Professor Denny"))).toEqual([true, false, false, false, true]);
    expect(flags(of(null, "Teacher Anna"))).toEqual([false, true]);
  });
});

describe("SPOKEN NAMES: silenced without touching anything else", () => {
  const all = readSpokenNames();

  it("covers the 21 Week 2 Tuesday top-ups, each bound to the very recording whose sync was proven", () => {
    expect(all.length).toBe(21);
    for (const n of all) {
      const lesson = lessons.find((l) => l.audio === n.audio);
      expect(lesson?.syncProof?.sha256, n.audio).toBe(n.sha256);
      expect(cleanPathname(n)).toMatch(/^audio\/lesson\/names-removed\/[\w-]+\.mp3$/);
    }
  });

  it("every silenced moment is short, in order, and over before a line's voice starts", () => {
    for (const n of all) {
      const starts = lessons.find((l) => l.audio === n.audio)!.lines.map((l) => l.startSec!);
      let before = 0;
      for (const [from, to] of n.names) {
        expect(from).toBeGreaterThanOrEqual(before);
        expect(to - from).toBeLessThan(1.1);
        const next = starts.find((s) => s > from)!;
        expect(next - to, `${n.audio} ${from}`).toBeGreaterThan(0.09);
        before = to;
      }
      expect(n.names.at(-1)![1], "the goodbye keeps everything").toBeLessThan(starts.at(-1)!);
    }
  });

  // MPEG-2 Layer III, 64 kbps, 24 kHz, mono: 192 bytes and 24 ms a frame.
  const frame = () => Uint8Array.from({ length: 192 }, (_, i) => [0xff, 0xf3, 0x84, 0xc4][i] ?? 0xaa);
  const mp3 = Uint8Array.from(Array.from({ length: 100 }, () => [...frame()]).flat());

  it("changes only the volume number of the frames inside a moment", () => {
    const r = muteMp3(mp3, [[1, 1.24]]);
    expect(r).toMatchObject({ frames: 100, muted: 10 });
    expect(r.bytes.length).toBe(mp3.length);
    const changed = [...r.bytes].flatMap((v, i) => (v === mp3[i] ? [] : [i]));
    for (const i of changed) {
      expect([7, 8]).toContain(i % 192); // bits 30–37 after the header
      expect(Math.floor(i / 192) * 0.024).toBeGreaterThan(0.95);
      expect(Math.floor(i / 192) * 0.024).toBeLessThan(1.25);
    }
    expect(muteMp3(mp3, []).bytes).toEqual(mp3);
  });

  it("leaves any other recording alone", () => {
    expect(withoutSpokenNames(mp3, all[0]!)).toBeNull();
    expect(withoutSpokenNames(mp3, { audio: "x.mp3", sha256: sha256(mp3), cleanSha256: "0".repeat(64), names: [[1, 1.2]] })).toBeNull();
    expect(() => muteMp3(new Uint8Array(500), [[0, 1]])).toThrow();
  });
});
