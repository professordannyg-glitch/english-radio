import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  TRANSCRIPT_FADE_PX,
  maxBoxHeight,
  sentencesOf,
  textPairs,
  textSizeOf,
  transcriptBoxHeight,
  transcriptScrollTop,
} from "@/lib/transcript";

interface Line { en: string; pt: string }
const DIR = "data/transcripts";
const library: Line[] = fs
  .readdirSync(DIR)
  .flatMap((f) => (JSON.parse(fs.readFileSync(`${DIR}/${f}`, "utf8")) as { lessons: { lines: Line[] }[] }).lessons)
  .flatMap((l) => l.lines);
const longest = [...library].sort((a, b) => b.en.length + b.pt.length - a.en.length - a.pt.length).slice(0, 200);
const squash = (t: string) => t.split(/\s+/).filter(Boolean).join(" ");

const PHONES = [[320, 568], [360, 640], [375, 667], [390, 844], [412, 915], [430, 932]] as const;
const COMPUTER = [1280, 800] as const;
/** Main and translation font size in px on a phone, as in SIZES of live-transcript.tsx. */
const FONT = { large: [20, 17], medium: [18, 16], small: [16, 15] } as const;

/** Height of a line on a screen, by wrapping its words at an average letter width (0.56 em bold, 0.5 em normal). */
function heightOn(width: number, { en, pt }: Line): number {
  const inner = Math.min(width, 672) - 40 - 40 + 24 - 12 - 26; // page, card, the box reaching out, its padding, the line's
  const rows = (text: string, font: number, em: number) => {
    let n = 1, used = 0;
    for (const w of text.split(" ")) {
      const px = w.length * font * em;
      if (used > 0 && used + font * em + px > inner) { n++; used = px; } else used += (used > 0 ? font * em : 0) + px;
    }
    return n;
  };
  const [main, second] = FONT[textSizeOf(en, pt)];
  return textPairs(en, pt).reduce((h, p) => h + rows(p.en, main, 0.56) * main * 1.4 + rows(p.pt!, second, 0.5) * second * 1.45 + 16, 58);
}

describe("TRANSCRIPT DISPLAY: nothing cut off on any screen", () => {
  it("never loses or changes a word of any line in the Library", () => {
    for (const { en, pt } of library) {
      const pairs = textPairs(en, pt);
      if (squash(pairs.map((p) => p.en).join(" ")) !== squash(en) || squash(pairs.map((p) => p.pt).join(" ")) !== squash(pt)) throw new Error(en);
    }
    expect(library.length).toBeGreaterThan(100_000);
  }, 60_000);

  it("puts each translation under its own sentence, and only when both sides match", () => {
    const en = "Now, the true meaning of Christmas, in depth. Wise men traveled from the east with gifts for the child. Dr. Smith lives in Washington, D.C. today, and he still tells this story every winter.";
    const pt = "Agora, o verdadeiro significado do Natal, em profundidade. Os reis magos viajaram do oriente com presentes para o menino. O Dr. Smith mora hoje em Washington, D.C. e ainda conta esta história todo inverno.";
    expect(sentencesOf(en)).toHaveLength(3);
    expect(textPairs(en, pt)).toHaveLength(3);
    expect(textPairs(en, pt)[1]!.pt).toMatch(/^Os reis magos/);
    expect(textPairs(en, pt.replace(". Os reis", ", e os reis"))).toEqual([{ en, pt: pt.replace(". Os reis", ", e os reis") }]);
    expect(textPairs("Good morning! How are you?", "Bom dia! Como vai?")).toHaveLength(1);
    expect(textPairs(en, null)).toEqual([{ en, pt: null }]);
  });

  it("shows the 200 longest lines whole, or scrolls through every part of them, on phones and computer", () => {
    for (const [width, height] of [...PHONES, COMPUTER]) {
      const heights = longest.map((l) => heightOn(width, l));
      heights.forEach((h, i) => {
        const box = transcriptBoxHeight(heights, i, height);
        expect(box).toBeLessThanOrEqual(maxBoxHeight(height));
        expect(box).toBeLessThan(height);
        const line = { top: 5000, height: h };
        const inside = (p: number) => {
          const top = line.top - transcriptScrollTop(line, box, p);
          return { top, bottom: top + h };
        };
        if (h <= box - 2 * TRANSCRIPT_FADE_PX) {
          // Whole, clear of the faded edges, in the middle, all the time.
          for (const p of [0, 0.5, 1]) {
            expect(inside(p).top).toBeGreaterThanOrEqual(TRANSCRIPT_FADE_PX);
            expect(inside(p).bottom).toBeLessThanOrEqual(box - TRANSCRIPT_FADE_PX);
            expect(Math.abs(inside(p).top - (box - inside(p).bottom))).toBeLessThan(1);
          }
        } else {
          expect(box).toBe(maxBoxHeight(height)); // as tall as the screen allows
          expect(inside(0).top).toBeCloseTo(TRANSCRIPT_FADE_PX); // first word
          expect(inside(1).bottom).toBeCloseTo(box - TRANSCRIPT_FADE_PX); // last word
        }
      });
    }
  });

  it("fits nearly every line of the Library whole, with its translation, on a normal phone", () => {
    const sample = library.filter((_, i) => i % 50 === 0);
    const whole = sample.filter((l) => heightOn(390, l) <= maxBoxHeight(844) - 2 * TRANSCRIPT_FADE_PX);
    expect(whole.length / sample.length).toBeGreaterThan(0.99);
  });

  it("moves through a very long line evenly and never backwards", () => {
    let last = -1;
    for (let p = 0; p <= 1.001; p += 0.01) {
      const top = transcriptScrollTop({ top: 1000, height: 1100 }, 700, p);
      expect(top).toBeGreaterThanOrEqual(last);
      expect(top - Math.max(last, 972)).toBeLessThan(12);
      last = top;
    }
  });

  it("grows before a long line starts and shows the neighbours when there is room", () => {
    const lines = [100, 100, 100, 480, 100, 100, 100, 100];
    expect(transcriptBoxHeight(lines, 1, 844)).toBeGreaterThanOrEqual(480 + 2 * TRANSCRIPT_FADE_PX);
    expect(transcriptBoxHeight(lines, 6, 844)).toBe(300 + 2 * TRANSCRIPT_FADE_PX);
    expect(transcriptBoxHeight([], -1, 844)).toBeGreaterThan(200);
  });

  it("keeps the phone layout: no fixed text height, no sideways scrolling, big buttons, dimmed neighbours", () => {
    const src = fs.readFileSync("components/player/live-transcript.tsx", "utf8");
    expect(src).not.toMatch(/truncate|line-clamp|whitespace-nowrap text|h-\[(8|12)\.5rem\]/);
    expect(src).toContain("overflow-x-hidden");
    expect(src).toContain("[overflow-wrap:anywhere]");
    expect(src).toContain("min-h-11"); // 44 px to tap
    expect(src).toContain("READING_PAUSE_MS");
  });
});
