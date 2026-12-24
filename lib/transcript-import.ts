// Bulk import of lesson scripts (CLAUDE.md §18.11). Pure: no DB, no network. A data file in data/transcripts/
// holds one level + weekday's scripts, already split by lesson, with the Portuguese written in beforehand (no
// runtime translation). This module matches them to Library lessons and turns them into the same script text and
// timed lines the Studio editor produces, so an imported transcript can be corrected in Studio like any other.
// Relative .ts imports: also run by plain Node in scripts/import-transcripts.ts.
import { LEVELS, WEEKDAYS, WEEKS, dayFits, type Level, type SegmentKind, type Weekday } from "./scheduler.ts";
import { specialOfTitle, SPECIALS, type Special } from "./specials.ts";
import { formatTime, prepareTranscript, type TranscriptLine, type TranscriptPause } from "./transcript.ts";

export interface ImportLine {
  speaker: string;
  en: string;
  pt: string;
  pause: TranscriptPause | null;
  /**
   * When this line's voice starts, in seconds into the lesson's audio file, measured from the audio itself
   * (first loud 40 ms frame after a silence, rounded up to 0.1 s so a line never lights before its voice).
   * Lessons with measured starts air with exact times instead of estimates (CLAUDE.md §18.5).
   */
  startSec?: number;
}

export interface ImportLesson {
  /** The lesson's title as printed in the PDF. */
  pdfTitle: string;
  /** The audio file named in the PDF, when it names one. */
  audio: string | null;
  lines: ImportLine[];
  /** Length of the audio file the starts were measured on (seconds). Another length = other audio: starts not used. */
  audioDurationSec?: number;
  /** The advance sync check, done on the MP3 on the owner's computer (§19). */
  syncProof?: SyncProof;
}

/** Result of comparing every line's start with where the voice really starts in the audio. */
export interface SyncProof {
  /** SHA-256 of the MP3 that was checked: only the very same file, byte for byte, is proven. */
  sha256: string;
  checkedLines: number;
  /** Smallest and largest delay between the voice starting and the line lighting up (negative = lights too early). */
  earliestSec: number;
  latestSec: number;
}

/** A line may light at most this long after its voice starts, and never before it. */
export const SYNC_MAX_LATE_SEC = 0.2;

/** Compares line starts with the speech runs [start, end] measured in the audio (§18.5): each line must begin a run. */
export function checkSync(starts: readonly number[], runs: readonly (readonly [number, number])[]): Omit<SyncProof, "sha256"> {
  let earliestSec = Infinity;
  let latestSec = -Infinity;
  for (const at of starts) {
    let off = Infinity;
    for (const [voice] of runs) if (Math.abs(at - voice) < Math.abs(off)) off = at - voice;
    earliestSec = Math.min(earliestSec, off);
    latestSec = Math.max(latestSec, off);
  }
  return { checkedLines: starts.length, earliestSec, latestSec };
}

/** Whether a lesson's sync is proven for an uploaded file: every line checked, none early, none late, same bytes. */
export function syncProven(lesson: ImportLesson, uploadedSha256: string): boolean {
  const p = lesson.syncProof;
  return (
    !!p &&
    hasMeasuredTimes(lesson) &&
    p.checkedLines === lesson.lines.length &&
    p.earliestSec >= -1e-6 &&
    p.latestSec <= SYNC_MAX_LATE_SEC + 1e-6 &&
    /^[0-9a-f]{64}$/.test(p.sha256) &&
    p.sha256 === uploadedSha256
  );
}

/** How far the Library's audio length may differ from the measured file before its measured starts are ignored. */
export const MEASURED_DURATION_TOLERANCE_SEC = 1;

/** Whether a lesson's measured starts belong to this audio (same file length), so they can be used as exact times. */
export function measuredTimesFit(lesson: ImportLesson, audioDurationSec: number): boolean {
  return (
    hasMeasuredTimes(lesson) &&
    typeof lesson.audioDurationSec === "number" &&
    Math.abs(lesson.audioDurationSec - audioDurationSec) <= MEASURED_DURATION_TOLERANCE_SEC
  );
}

export interface ImportFile {
  /** The PDF the scripts came from (shown in the Studio editor and the import log). */
  source: string;
  level: Level;
  weekday: Weekday;
  /** The week (1–4) these scripts belong to (§19); missing = Week 1 (the first files). */
  week?: number;
  /** Scripts of a special day (§22) instead of a week: matched by exact title among that special's own lessons. */
  special?: Special["id"];
  /** Owner-confirmed answers for ambiguous titles: PDF title → exact Library title. */
  confirmed?: Record<string, string>;
  lessons: ImportLesson[];
}

/** 0 = no week: a special day's file. */
export function weekOfFile(file: Pick<ImportFile, "week" | "special">): number {
  return file.special ? 0 : (file.week ?? 1);
}

export interface LibraryLesson {
  id: string;
  title: string;
  kind: SegmentKind;
  level: Level | null;
  days: number;
  /** null = No week: never matched. Omitted (tests) = Week 1. */
  week?: number | null;
  durationSec: number;
}

export type MatchResult =
  | { status: "matched"; method: "exact" | "fuzzy" | "confirmed"; lesson: ImportLesson; asset: LibraryLesson; score: number }
  | { status: "ambiguous"; lesson: ImportLesson; candidates: { asset: LibraryLesson; score: number }[] }
  | { status: "unmatched"; lesson: ImportLesson; reason: string };

/** Lower-case words of a title without the level prefix, the file extension, punctuation or filler words. */
export function titleWords(title: string): string[] {
  return levelFreeWords(title).filter((w) => !STOP_WORDS.has(w));
}

/** Every word of a title, small words included, as one string (level prefix, extension and punctuation removed). */
const allWords = (title: string) => levelFreeWords(title).join(" ");

function levelFreeWords(title: string): string[] {
  const words = title
    .toLowerCase()
    .replace(/\.mp3$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  if (words[0] && (LEVELS as readonly string[]).includes(words[0])) words.shift();
  return words;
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
 * Matches every script to one Library lesson of the file's week and level that airs on its weekday: exact first, then fuzzy
 * (word overlap ≥ 0.6 with a clear winner), then owner-confirmed titles. Ambiguous and unmatched scripts are reported,
 * never saved. A Library lesson is never given two scripts.
 */
export function matchLessons(file: ImportFile, library: readonly LibraryLesson[]): MatchResult[] {
  const pool = library.filter(
    (a) =>
      a.kind === "lesson" &&
      a.level === file.level &&
      // A special's lessons air by date (§22), whatever week and day they were filed under; a week's scripts never go to them.
      (file.special
        ? specialOfTitle(a.title)?.id === file.special
        : specialOfTitle(a.title) === null && dayFits(a, file.weekday) && (a.week === undefined ? 1 : a.week) === weekOfFile(file)),
  );
  const results: MatchResult[] = file.lessons.map((lesson) => {
    const confirmedTitle = file.confirmed?.[lesson.pdfTitle];
    if (confirmedTitle) {
      const asset = pool.find((a) => a.title === confirmedTitle);
      return asset
        ? { status: "matched", method: "confirmed", lesson, asset, score: 1 }
        : { status: "unmatched", lesson, reason: `confirmed title "${confirmedTitle}" is not a ${file.level} lesson on ${file.weekday}` };
    }
    let exact = pool.filter((a) => isExact(lesson, a));
    // "A Day at the Beach" vs "Day at the Beach": several titles equal without the small words, so keep the one whose
    // words are all the same, small words included (if exactly one is).
    if (exact.length > 1) {
      const strict = exact.filter((a) => allWords(a.title) === allWords(lesson.pdfTitle));
      if (strict.length === 1) exact = strict;
    }
    if (exact.length === 1) return { status: "matched", method: "exact", lesson, asset: exact[0]!, score: 1 };
    if (exact.length > 1) return { status: "ambiguous", lesson, candidates: exact.map((asset) => ({ asset, score: 1 })) };
    if (file.special) return { status: "unmatched", lesson, reason: `no ${file.level} lesson of this special has exactly this title` };

    const keys = [lesson.pdfTitle, ...(lesson.audio ? [lesson.audio] : [])];
    const scored = pool
      .map((asset) => ({ asset, score: Math.max(...keys.map((k) => titleScore(k, asset.title))) }))
      .filter((c) => c.score >= FUZZY_MIN_SCORE)
      .sort((p, q) => q.score - p.score);
    const [best, second] = scored;
    if (!best) {
      const elsewhere = library.find((a) => a.kind === "lesson" && keys.some((k) => titleScore(k, a.title) >= FUZZY_MIN_SCORE));
      const reason = elsewhere
        ? `closest Library lesson "${elsewhere.title}" is not a ${file.level} lesson on ${file.weekday} of week ${weekOfFile(file)}`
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

/** Whether every line of a lesson has a start measured from its audio. */
export function hasMeasuredTimes(lesson: ImportLesson): boolean {
  return lesson.lines.length > 0 && lesson.lines.every((l) => typeof l.startSec === "number" && Number.isFinite(l.startSec));
}

/**
 * Script text in the Studio editor's format, pause markers included, so re-saving it in Studio gives the same times.
 * Measured starts are written as timestamps (kept exactly); `{ times: false }` gives the text as it was imported before
 * starts were measured (used to recognise an untouched old import, which may be re-timed).
 */
export function importScriptText(
  file: Pick<ImportFile, "source">,
  lesson: ImportLesson,
  options: { times?: boolean } = {},
): string {
  const timed = (options.times ?? true) && hasMeasuredTimes(lesson);
  const head = [
    `${IMPORT_MARKER}${file.source}: ${lesson.pdfTitle}`,
    timed
      ? "# Times are measured from the audio: each line starts when its voice starts. Edit and save to correct them."
      : "# Times are estimated from the audio length (repeat and quiz pauses included). Edit and save to correct them.",
  ];
  const body = lesson.lines.map((l) => {
    const pause = l.pause === "repeat" ? " [repeat]" : l.pause === "answer" ? " [pause to answer]" : "";
    const at = timed ? `[${formatTime(l.startSec!)}] ` : "";
    return `${at}${l.speaker}: ${l.en.replace(/\|/g, "/")}${pause} | ${l.pt.replace(/\|/g, "/")}`;
  });
  return [...head, ...body].join("\n");
}

/** The timed lines stored for an imported lesson (same path as a Studio save: parse the text, time it to the audio). */
export function importedTranscript(
  file: Pick<ImportFile, "source">,
  lesson: ImportLesson,
  audioDurationSec: number,
): { ok: true; source: string; lines: TranscriptLine[]; estimated: number } | { ok: false; error: string } {
  // Measured starts only for the audio they were measured on; a replaced file gets estimated times instead.
  const source = importScriptText(file, lesson, { times: measuredTimesFit(lesson, audioDurationSec) });
  const prepared = prepareTranscript(source, audioDurationSec);
  return prepared.ok ? { ok: true, source, lines: prepared.lines, estimated: prepared.estimated } : prepared;
}

/** Problems with an import file: wrong level/weekday, empty lessons, missing speaker, English or Portuguese. */
export function importFileErrors(file: ImportFile): string[] {
  const errors: string[] = [];
  if (!(LEVELS as readonly string[]).includes(file.level)) errors.push(`unknown level "${file.level}"`);
  if (!(WEEKDAYS as readonly string[]).includes(file.weekday)) errors.push(`unknown weekday "${file.weekday}"`);
  if (file.special) {
    if (!SPECIALS.some((s) => s.id === file.special)) errors.push(`unknown special "${file.special}"`);
  } else if (!(WEEKS as readonly number[]).includes(weekOfFile(file))) errors.push(`unknown week "${file.week}"`);
  for (const lesson of file.lessons) {
    if (lesson.lines.length === 0) errors.push(`${lesson.pdfTitle}: no lines`);
    for (const [i, l] of lesson.lines.entries()) {
      if (!l.speaker?.trim() || !l.en?.trim() || !l.pt?.trim()) errors.push(`${lesson.pdfTitle}, line ${i + 1}: speaker, English and Portuguese are all required`);
    }
    const timed = lesson.lines.filter((l) => l.startSec !== undefined).length;
    if (timed > 0 && !hasMeasuredTimes(lesson)) errors.push(`${lesson.pdfTitle}: measured starts on some lines only (${timed} of ${lesson.lines.length})`);
    else if (timed > 0) {
      for (const [i, l] of lesson.lines.entries()) {
        const prev = lesson.lines[i - 1]?.startSec ?? -1;
        if (l.startSec! < 0 || l.startSec! <= prev) errors.push(`${lesson.pdfTitle}, line ${i + 1}: measured start ${l.startSec} is not after the line before`);
      }
    }
  }
  return errors;
}

const BROKEN = "\uFFFD";

/**
 * A stored script whose accented letters were lost in the first PDF reading ("caf\uFFFD"): each broken line is replaced by the
 * line of the corrected script that is the same letter for letter everywhere else, its time included. Every other line,
 * the owner's edits included, stays as it is. null = nothing broken, or no certain correction for all of it.
 */
export function repairBrokenLetters(stored: string, corrected: string): string | null {
  if (!stored.includes(BROKEN)) return null;
  const good = [...new Set(corrected.split("\n"))].filter((l) => !l.includes(BROKEN));
  const fits = (broken: string, line: string) => {
    const [a, b] = [[...broken], [...line]];
    return a.length === b.length && a.every((c, i) => c === BROKEN || c === b[i]);
  };
  const lines = stored.split("\n").map((line) => {
    if (!line.includes(BROKEN)) return line;
    const found = good.filter((g) => fits(line, g));
    return found.length === 1 ? found[0]! : line;
  });
  const text = lines.join("\n");
  return text.includes(BROKEN) ? null : text;
}
