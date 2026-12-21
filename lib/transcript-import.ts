// Bulk import of lesson scripts (CLAUDE.md §18.11). Pure: no DB, no network. A data file in data/transcripts/
// holds one level + weekday's scripts, already split by lesson, with the Portuguese written in beforehand (no
// runtime translation). This module matches them to Library lessons and turns them into the same script text and
// timed lines the Studio editor produces, so an imported transcript can be corrected in Studio like any other.
// Relative .ts imports: also run by plain Node in scripts/import-transcripts.ts.
import { LEVELS, WEEKDAYS, dayFits, type Level, type SegmentKind, type Weekday } from "./scheduler.ts";
import { prepareTranscript, type TranscriptLine, type TranscriptPause } from "./transcript.ts";

export interface ImportLine {
  speaker: string;
  en: string;
  pt: string;
  pause: TranscriptPause | null;
}

export interface ImportLesson {
  /** The lesson's title as printed in the PDF. */
  pdfTitle: string;
  /** The audio file named in the PDF, when it names one. */
  audio: string | null;
  lines: ImportLine[];
}

export interface ImportFile {
  /** The PDF the scripts came from (shown in the Studio editor and the import log). */
  source: string;
  level: Level;
  weekday: Weekday;
  /** Owner-confirmed answers for ambiguous titles: PDF title → exact Library title. */
  confirmed?: Record<string, string>;
  lessons: ImportLesson[];
}

export interface LibraryLesson {
  id: string;
  title: string;
  kind: SegmentKind;
  level: Level | null;
  days: number;
  durationSec: number;
}

export type MatchResult =
  | { status: "matched"; method: "exact" | "fuzzy" | "confirmed"; lesson: ImportLesson; asset: LibraryLesson; score: number }
  | { status: "ambiguous"; lesson: ImportLesson; candidates: { asset: LibraryLesson; score: number }[] }
  | { status: "unmatched"; lesson: ImportLesson; reason: string };

/** Lower-case words of a title without the level prefix, the file extension, punctuation or filler words. */
export function titleWords(title: string): string[] {
  const words = title
    .toLowerCase()
    .replace(/\.mp3$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  if (words[0] && (LEVELS as readonly string[]).includes(words[0])) words.shift();
  return words.filter((w) => !STOP_WORDS.has(w));
}
const STOP_WORDS = new Set(["a", "an", "the", "and", "of", "in", "at", "on", "for", "to", "with"]);

/** A word without a plural "s", so "Meeting" and "Meetings" count as the same word when comparing titles. */
const stem = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** Word-set similarity (Jaccard) between two titles, 0…1; word order and plural "s" are ignored. */
export function titleScore(a: string, b: string): number {
  const x = new Set(titleWords(a).map(stem));
  const y = new Set(titleWords(b).map(stem));
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared);
}

export const FUZZY_MIN_SCORE = 0.6;
/** A fuzzy winner must beat the runner-up by this much, else the match is reported as ambiguous. */
export const FUZZY_MARGIN = 0.15;

/** Exact: the Library title is the PDF's audio file name, or the same words in the same order as the PDF title. */
function isExact(lesson: ImportLesson, asset: LibraryLesson): boolean {
  if (lesson.audio && asset.title === lesson.audio.replace(/\.mp3$/i, "")) return true;
  return titleWords(asset.title).join(" ") === titleWords(lesson.pdfTitle).join(" ");
}

/**
 * Matches every script to one Library lesson of the file's level that airs on its weekday: exact first, then fuzzy
 * (word overlap ≥ 0.6 with a clear winner), then owner-confirmed titles. Ambiguous and unmatched scripts are reported,
 * never saved. A Library lesson is never given two scripts.
 */
export function matchLessons(file: ImportFile, library: readonly LibraryLesson[]): MatchResult[] {
  const pool = library.filter((a) => a.kind === "lesson" && a.level === file.level && dayFits(a, file.weekday));
  const results: MatchResult[] = file.lessons.map((lesson) => {
    const confirmedTitle = file.confirmed?.[lesson.pdfTitle];
    if (confirmedTitle) {
      const asset = pool.find((a) => a.title === confirmedTitle);
      return asset
        ? { status: "matched", method: "confirmed", lesson, asset, score: 1 }
        : { status: "unmatched", lesson, reason: `confirmed title "${confirmedTitle}" is not a ${file.level} lesson on ${file.weekday}` };
    }
    const exact = pool.filter((a) => isExact(lesson, a));
    if (exact.length === 1) return { status: "matched", method: "exact", lesson, asset: exact[0]!, score: 1 };
    if (exact.length > 1) return { status: "ambiguous", lesson, candidates: exact.map((asset) => ({ asset, score: 1 })) };

    const keys = [lesson.pdfTitle, ...(lesson.audio ? [lesson.audio] : [])];
    const scored = pool
      .map((asset) => ({ asset, score: Math.max(...keys.map((k) => titleScore(k, asset.title))) }))
      .filter((c) => c.score >= FUZZY_MIN_SCORE)
      .sort((p, q) => q.score - p.score);
    const [best, second] = scored;
    if (!best) {
      const elsewhere = library.find((a) => a.kind === "lesson" && keys.some((k) => titleScore(k, a.title) >= FUZZY_MIN_SCORE));
      const reason = elsewhere
        ? `closest Library lesson "${elsewhere.title}" is not a ${file.level} lesson on ${file.weekday}`
        : "no Library lesson with a similar title";
      return { status: "unmatched", lesson, reason };
    }
    if (second && best.score - second.score < FUZZY_MARGIN) return { status: "ambiguous", lesson, candidates: scored.slice(0, 3) };
    return { status: "matched", method: "fuzzy", lesson, asset: best.asset, score: best.score };
  });

  // One script per Library lesson: if two scripts landed on the same lesson, both become ambiguous.
  const byAsset = new Map<string, number>();
  for (const r of results) if (r.status === "matched") byAsset.set(r.asset.id, (byAsset.get(r.asset.id) ?? 0) + 1);
  return results.map((r) =>
    r.status === "matched" && (byAsset.get(r.asset.id) ?? 0) > 1
      ? { status: "ambiguous", lesson: r.lesson, candidates: [{ asset: r.asset, score: r.score }] }
      : r,
  );
}

export const IMPORT_MARKER = "# Imported from ";

/** Script text in the Studio editor's format, pause markers included, so re-saving it in Studio gives the same times. */
export function importScriptText(file: Pick<ImportFile, "source">, lesson: ImportLesson): string {
  const head = [
    `${IMPORT_MARKER}${file.source}: ${lesson.pdfTitle}`,
    "# Times are estimated from the audio length (repeat and quiz pauses included). Edit and save to correct them.",
  ];
  const body = lesson.lines.map((l) => {
    const pause = l.pause === "repeat" ? " [repeat]" : l.pause === "answer" ? " [pause to answer]" : "";
    return `${l.speaker}: ${l.en.replace(/\|/g, "/")}${pause} | ${l.pt.replace(/\|/g, "/")}`;
  });
  return [...head, ...body].join("\n");
}

/** The timed lines stored for an imported lesson (same path as a Studio save: parse the text, time it to the audio). */
export function importedTranscript(
  file: Pick<ImportFile, "source">,
  lesson: ImportLesson,
  audioDurationSec: number,
): { ok: true; source: string; lines: TranscriptLine[]; estimated: number } | { ok: false; error: string } {
  const source = importScriptText(file, lesson);
  const prepared = prepareTranscript(source, audioDurationSec);
  return prepared.ok ? { ok: true, source, lines: prepared.lines, estimated: prepared.estimated } : prepared;
}

/** Problems with an import file: wrong level/weekday, empty lessons, missing speaker, English or Portuguese. */
export function importFileErrors(file: ImportFile): string[] {
  const errors: string[] = [];
  if (!(LEVELS as readonly string[]).includes(file.level)) errors.push(`unknown level "${file.level}"`);
  if (!(WEEKDAYS as readonly string[]).includes(file.weekday)) errors.push(`unknown weekday "${file.weekday}"`);
  for (const lesson of file.lessons) {
    if (lesson.lines.length === 0) errors.push(`${lesson.pdfTitle}: no lines`);
    for (const [i, l] of lesson.lines.entries()) {
      if (!l.speaker?.trim() || !l.en?.trim() || !l.pt?.trim()) errors.push(`${lesson.pdfTitle}, line ${i + 1}: speaker, English and Portuguese are all required`);
    }
  }
  return errors;
}
