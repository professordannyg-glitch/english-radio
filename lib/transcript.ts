// Live transcripts (CLAUDE.md §18). Pure: no DB, no Date.now(), no network. Shared by the player (client),
// the Studio editor (client preview) and the server (saving). Translations come ONLY from the stored
// Portuguese lines: no translation APIs, no AI, nothing paid.
import { audioOffsetSec, dayClock, findSegmentIndex, type Segment } from "./scheduler.ts";

/** One timed line of a lesson script. Times are seconds into the lesson's audio file. */
export interface TranscriptLine {
  startSec: number;
  endSec: number;
  speaker: string | null;
  en: string;
  pt: string | null;
}

/** A parsed line before timing: start/end are null where the script gave no timestamp. */
export interface DraftLine {
  startSec: number | null;
  endSec: number | null;
  speaker: string | null;
  en: string;
  pt: string | null;
  /** A listener pause after the line: "repeat" (say it back) or "answer" (quiz). Only affects timing estimates. */
  pause?: TranscriptPause | null;
  /** 1-based line in the pasted text, for error messages. */
  sourceLine: number;
}

export type TranscriptPause = "repeat" | "answer";

export const MAX_SCRIPT_CHARS = 200_000;
export const MAX_TRANSCRIPT_LINES = 2_000;

// ---------------------------------------------------------------------------
// Language modes
// ---------------------------------------------------------------------------

export const TRANSCRIPT_MODES = ["en", "en-pt", "pt"] as const;
export type TranscriptMode = (typeof TRANSCRIPT_MODES)[number];
export const TRANSCRIPT_MODE_LABELS: Record<TranscriptMode, string> = {
  en: "English",
  "en-pt": "English + Português",
  pt: "Português",
};
export const TRANSCRIPT_MODE_STORAGE_KEY = "pdr.transcriptMode";

export function isTranscriptMode(value: unknown): value is TranscriptMode {
  return typeof value === "string" && (TRANSCRIPT_MODES as readonly string[]).includes(value);
}

/** Default from the device language (navigator.language): Portuguese devices get English + Portuguese. */
export function defaultTranscriptMode(language: string | null | undefined): TranscriptMode {
  return language && /^pt\b/i.test(language.trim()) ? "en-pt" : "en";
}

/** A saved choice wins; otherwise the device language decides. */
export function initialTranscriptMode(saved: string | null | undefined, language: string | null | undefined): TranscriptMode {
  return isTranscriptMode(saved) ? saved : defaultTranscriptMode(language);
}

export function hasPortuguese(lines: readonly Pick<TranscriptLine, "pt">[]): boolean {
  return lines.some((l) => !!l.pt?.trim());
}

/** Without stored Portuguese lines only English is offered, whatever the listener picked. */
export function effectiveMode(mode: TranscriptMode, lines: readonly Pick<TranscriptLine, "pt">[]): TranscriptMode {
  return hasPortuguese(lines) ? mode : "en";
}

/** The text rows to draw for one line in a mode. A Portuguese-only view falls back to English on an untranslated line. */
export function lineTexts(line: Pick<TranscriptLine, "en" | "pt">, mode: TranscriptMode): { primary: string; secondary: string | null } {
  const pt = line.pt?.trim() || null;
  if (mode === "pt") return { primary: pt ?? line.en, secondary: null };
  if (mode === "en-pt") return { primary: line.en, secondary: pt };
  return { primary: line.en, secondary: null };
}

// ---------------------------------------------------------------------------
// Sync with the deterministic day clock
// ---------------------------------------------------------------------------

/**
 * Where the live audio is inside its file right now, from the station day clock only (§5.1), so every listener
 * sees the same line at the same second, whatever they did with pause/play or a reload.
 */
export function liveAudioPosition(
  segments: readonly Segment[],
  audio: Readonly<Record<string, { durationSec: number }>>,
  nowUTCms: number,
  epochUTCms: number,
): { segment: Segment; offsetSec: number } | null {
  const { secondsOfDay } = dayClock(nowUTCms, epochUTCms);
  const segment = segments[findSegmentIndex(segments, secondsOfDay)];
  if (!segment) return null;
  const fileSec = audio[segment.assetId]?.durationSec ?? segment.durationSec;
  return { segment, offsetSec: audioOffsetSec(segment, Math.max(0, secondsOfDay - segment.startSec), fileSec) };
}

/** Index of the line being spoken: the last line that has started (it stays highlighted through a pause in speech); -1 before the first. */
export function lineIndexAt(lines: readonly Pick<TranscriptLine, "startSec">[], offsetSec: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]!.startSec <= offsetSec) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** Previous, current and next line for the preview; null when there is nothing to show. */
export function transcriptWindow<T extends Pick<TranscriptLine, "startSec">>(
  lines: readonly T[],
  offsetSec: number,
): { index: number; prev: T | null; current: T | null; next: T | null } | null {
  if (lines.length === 0) return null;
  const index = lineIndexAt(lines, offsetSec);
  return {
    index,
    prev: index > 0 ? lines[index - 1]! : null,
    current: index >= 0 ? lines[index]! : null,
    next: lines[index + 1] ?? null,
  };
}

// ---------------------------------------------------------------------------
// Highlight timing: the line lights up when its voice starts, never before (owner rule, 21 Dec 2026)
// ---------------------------------------------------------------------------

/**
 * Default wait after a line's (estimated) start before it lights up: the short breath between speakers plus the
 * decoder/speaker delay. A lesson can add its own offset with "# sync: +0.8" (see shiftLines).
 */
export const HIGHLIGHT_DELAY_SEC = 0.4;
/** A voice onset this much before a line's estimate starts that line (estimates can run late as well as early). */
export const VOICE_EARLY_SEC = 1.5;
/** Longest wait for the voice after a line's estimate; then the line lights up anyway (missed onset, music under speech). */
export const VOICE_WAIT_SEC = 2.5;
/** Silence this long, then sound, counts as a new spoken line starting. */
export const VOICE_MIN_SILENCE_SEC = 0.3;
/** Level (RMS, 0–1) below which the audio counts as silence. */
export const VOICE_SILENCE_LEVEL = 0.02;
/** Sound with no silence for this long (music under the voice) means onsets can't be found: fall back to estimates. */
export const VOICE_CONTINUOUS_SEC = 20;

/**
 * The position the listener actually hears: the audio element's time while it is playing this lesson (minus the
 * output latency), else the station day clock (paused, loading, not started). The player keeps the audio within 1.5 s
 * of the clock, so listeners still agree, and each one sees the line they are hearing.
 */
export function heardPosition(input: {
  clockOffsetSec: number;
  audioOffsetSec: number | null;
  playing: boolean;
  latencySec?: number;
}): { offsetSec: number; heard: boolean } {
  if (input.playing && input.audioOffsetSec !== null && Number.isFinite(input.audioOffsetSec)) {
    return { offsetSec: Math.max(0, input.audioOffsetSec - Math.max(0, input.latencySec ?? 0)), heard: true };
  }
  return { offsetSec: input.clockOffsetSec, heard: false };
}

/**
 * Finds where spoken lines start in the audio being heard: sound after at least VOICE_MIN_SILENCE_SEC of silence.
 * Positions are seconds into the lesson file, so they stay valid after a pause, a seek or a re-sync; only the
 * silence tracking restarts when the position jumps. Pure: the player feeds it analyser levels.
 */
export class VoiceOnsets {
  readonly onsets: number[] = [];
  private quietSince: number | null = null;
  private loud = false;
  private lastPos: number | null = null;
  private loudSince: number | null = null;

  private readonly silenceLevel: number;
  private readonly minSilenceSec: number;

  // Plain fields, not constructor parameter properties: the deploy runs scripts/import-transcripts.ts with
  // Node's type stripping, which refuses parameter properties (b998c65 broke the import that way).
  constructor(silenceLevel = VOICE_SILENCE_LEVEL, minSilenceSec = VOICE_MIN_SILENCE_SEC) {
    this.silenceLevel = silenceLevel;
    this.minSilenceSec = minSilenceSec;
  }

  /** One level sample (RMS 0–1) at a position in the file. */
  feed(positionSec: number, level: number): void {
    if (this.lastPos !== null && (positionSec < this.lastPos || positionSec - this.lastPos > 1)) {
      // Seek or stall: whatever silence we were measuring is unknown now.
      this.quietSince = null;
      this.loud = level >= this.silenceLevel;
      this.loudSince = this.loud ? positionSec : null;
    }
    this.lastPos = positionSec;
    if (level < this.silenceLevel) {
      if (this.loud || this.quietSince === null) this.quietSince = positionSec;
      this.loud = false;
      this.loudSince = null;
      return;
    }
    if (this.loudSince === null) this.loudSince = positionSec;
    if (!this.loud && this.quietSince !== null && positionSec - this.quietSince >= this.minSilenceSec) {
      const last = this.onsets.at(-1);
      if (last === undefined || positionSec > last) this.onsets.push(positionSec);
      else if (!this.onsets.includes(positionSec)) {
        this.onsets.push(positionSec);
        this.onsets.sort((a, b) => a - b);
      }
      if (this.onsets.length > 400) this.onsets.splice(0, this.onsets.length - 400);
    }
    this.loud = true;
  }

  /** False while the audio has had no silence for VOICE_CONTINUOUS_SEC (e.g. music under the voice): onsets can't be trusted. */
  usable(positionSec: number): boolean {
    return this.loudSince === null || positionSec - this.loudSince <= VOICE_CONTINUOUS_SEC;
  }

  reset(): void {
    this.onsets.length = 0;
    this.quietSince = null;
    this.loud = false;
    this.lastPos = null;
    this.loudSince = null;
  }
}

/**
 * When each line lights up. Without voice information: its start + delay. With onsets heard near the position: the
 * first voice onset from VOICE_EARLY_SEC before its start (after the previous line lit up), or VOICE_WAIT_SEC after its
 * start if no voice was heard. So a line never lights up before its own voice starts, and never waits for ever.
 */
export function highlightTimes(
  lines: readonly Pick<TranscriptLine, "startSec">[],
  onsets: readonly number[],
  useVoice: boolean,
  delaySec = HIGHLIGHT_DELAY_SEC,
): number[] {
  const times: number[] = [];
  let prev = -Infinity;
  let k = 0;
  for (const line of lines) {
    let t = line.startSec + delaySec;
    if (useVoice) {
      const earliest = line.startSec - VOICE_EARLY_SEC;
      while (k < onsets.length && (onsets[k]! < earliest || onsets[k]! <= prev)) k++;
      const o = onsets[k];
      if (o !== undefined && o <= line.startSec + VOICE_WAIT_SEC) {
        t = o;
        k++;
      } else t = line.startSec + VOICE_WAIT_SEC;
    }
    t = Math.max(t, prev); // lines light up in order
    times.push(t);
    prev = t;
  }
  return times;
}

/**
 * The highlighted line at a position: the last line whose highlight time has come (-1 before the first).
 * `voice` = the onsets heard while the audio plays (with a working analyser): lines wait for their voice. Without it
 * (paused, no analyser) this is lineIndexAt shifted by the delay, so pause, resume and reload agree for everyone.
 */
/**
 * The line to highlight now. Exact transcripts (every start measured from the audio, or typed in) light each line at its
 * start, with no delay and no voice guessing: never before the voice, at most one player tick after. Estimated
 * transcripts fall back to voice onsets around the estimates (highlightIndexAt).
 */
export function liveHighlightIndex(
  lines: readonly Pick<TranscriptLine, "startSec">[],
  offsetSec: number,
  options: { exact: boolean; voice?: { readonly onsets: readonly number[] } | null },
): number {
  if (options.exact) return lineIndexAt(lines, offsetSec);
  return highlightIndexAt(lines, offsetSec, options.voice ?? null);
}

export function highlightIndexAt(
  lines: readonly Pick<TranscriptLine, "startSec">[],
  offsetSec: number,
  voice: { readonly onsets: readonly number[] } | null = null,
  delaySec = HIGHLIGHT_DELAY_SEC,
): number {
  if (!voice) return lineIndexAt(lines, offsetSec - delaySec);
  const times = highlightTimes(lines, voice.onsets, true, delaySec);
  return lineIndexAt(times.map((t) => ({ startSec: t })), offsetSec);
}

// ---------------------------------------------------------------------------
// Live-window delivery: listeners get only the lines around the live moment, never the whole script
// (complete scripts are sold, §15). The server serves a chunk only while its lesson is on air.
// ---------------------------------------------------------------------------

export const TRANSCRIPT_CHUNK_SEC = 60;

/** Which chunk an offset (seconds into the lesson audio) falls in. */
export function chunkOf(offsetSec: number): number {
  return Math.max(0, Math.floor(offsetSec / TRANSCRIPT_CHUNK_SEC));
}

/** Lines overlapping chunk k and its neighbours: [(k-1)·60, (k+2)·60) seconds, enough for previous, current and next. */
export function transcriptChunk<T extends Pick<TranscriptLine, "startSec" | "endSec">>(lines: readonly T[], chunk: number): T[] {
  const from = (chunk - 1) * TRANSCRIPT_CHUNK_SEC;
  const to = (chunk + 2) * TRANSCRIPT_CHUNK_SEC;
  return lines.filter((l) => l.endSec > from && l.startSec < to);
}

/** A chunk may be served only near the live position (one chunk of slack for clock differences). */
export function chunkAllowed(liveOffsetSec: number | null, chunk: number): boolean {
  if (liveOffsetSec === null || !Number.isInteger(chunk) || chunk < 0) return false;
  return Math.abs(chunk - chunkOf(liveOffsetSec)) <= 1;
}

/**
 * Where an asset is in its audio right now, if it is on air (with slackSec around its slot for clock differences
 * and hand-offs); null when it is not airing. Pure: the caller passes the station clock's secondsOfDay.
 */
export function liveOffsetForAsset(
  segments: readonly Segment[],
  assetId: string,
  secondsOfDay: number,
  slackSec = 30,
): number | null {
  for (const s of segments) {
    if (s.assetId !== assetId) continue;
    if (secondsOfDay < s.startSec - slackSec || secondsOfDay > s.endSec + slackSec) continue;
    return Math.min(Math.max(0, secondsOfDay - s.startSec), s.durationSec);
  }
  return null;
}

/** Merges fetched chunks into one list ordered by start time, without duplicates. */
export function mergeLines<T extends Pick<TranscriptLine, "startSec" | "en">>(a: readonly T[], b: readonly T[]): T[] {
  const byKey = new Map<string, T>();
  for (const l of [...a, ...b]) byKey.set(`${l.startSec}|${l.en}`, l);
  return [...byKey.values()].sort((x, y) => x.startSec - y.startSec);
}

// ---------------------------------------------------------------------------
// Parsing a pasted script
// ---------------------------------------------------------------------------

const TIME = String.raw`(?:\d{1,2}:)?\d{1,3}:\d{2}(?:[.,]\d{1,3})?|\d+(?:[.,]\d{1,3})?`;
const TIMESTAMP = new RegExp(String.raw`^\[\s*(${TIME})\s*(?:(?:-->|[-–—])\s*(${TIME})\s*)?\]\s*`);
const PT_PREFIX = /^(?:pt|pt-br|português|portugues|tradução|traducao)\s*[:>]\s*/i;
const SPEAKER = /^([\p{L}][\p{L}\p{N} .'’-]{0,30}?)\s*:\s+(?=\S)/u;
/** Listener pause markers from the lesson scripts: "[repeat]", "[pause to repeat]", "[pause to answer]", "[pause: answer out loud]". */
const PAUSE_MARK = /\[\s*(repeat|pause to repeat|pause to answer|pause\s*:\s*answer out loud|pause)\s*\]/gi;

function pauseKind(mark: string): TranscriptPause {
  return /repeat/i.test(mark) ? "repeat" : "answer";
}

/** Removes pause markers from a text and says which pause (the last one) it had. */
function takePause(text: string): { text: string; pause: TranscriptPause | null } {
  let pause: TranscriptPause | null = null;
  const stripped = text.replace(PAUSE_MARK, (_m, kind: string) => {
    pause = pauseKind(kind);
    return " ";
  });
  return { text: clean(stripped), pause };
}

/** "1:02:03.5", "02:03", "2:03,5" or plain seconds → seconds. */
export function parseTime(text: string): number | null {
  const parts = text.trim().replace(",", ".").split(":");
  if (parts.length > 3 || parts.some((p) => p === "" || !/^\d+(?:\.\d+)?$/.test(p))) return null;
  const nums = parts.map(Number);
  if (nums.slice(1).some((n) => n >= 60)) return null;
  const sec = nums.reduce((acc, n) => acc * 60 + n, 0);
  return Number.isFinite(sec) ? sec : null;
}

/** 75.5 → "1:15.5"; 3723 → "1:02:03". */
export function formatTime(sec: number): string {
  const total = Math.max(0, Math.round(sec * 10) / 10);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = (Number.isInteger(s) ? String(s) : s.toFixed(1)).padStart(Number.isInteger(s) ? 2 : 4, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

type ParseResult = { ok: true; lines: DraftLine[]; syncOffsetSec?: number } | { ok: false; error: string };

/** Per-lesson sync offset limits (seconds), from a "# sync: +0.8" line in the script. */
export const MAX_SYNC_OFFSET_SEC = 10;
const SYNC_LINE = /^#\s*sync\s*[:=]?\s*([+-]?\d+(?:[.,]\d+)?)\s*(?:s|sec|seconds?)?\s*$/i;

/** Reads a "# sync: +0.8" line: shifts every line of this lesson by that many seconds (later when positive). */
export function parseSyncLine(line: string): number | null {
  const m = line.trim().match(SYNC_LINE);
  if (!m) return null;
  const n = Number(m[1]!.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

function clean(text: unknown): string {
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
}

function parseJsonScript(text: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "That looks like JSON but it can't be read. Check the brackets and commas." };
  }
  const list = Array.isArray(data) ? data : (data as { lines?: unknown })?.lines;
  if (!Array.isArray(list)) return { ok: false, error: "JSON scripts must be a list of lines: [{ \"start\": 0, \"en\": \"…\", \"pt\": \"…\" }]." };
  const lines: DraftLine[] = [];
  for (const [i, raw] of list.entries()) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const time = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" ? parseTime(v) : null);
    const en = clean(o.en ?? o.english ?? o.text);
    if (!en) return { ok: false, error: `Line ${i + 1} has no English text ("en").` };
    lines.push({
      startSec: time(o.start ?? o.startSec),
      endSec: time(o.end ?? o.endSec),
      speaker: clean(o.speaker) || null,
      en,
      pt: clean(o.pt ?? o.portuguese) || null,
      ...(o.pause === "repeat" || o.pause === "answer" ? { pause: o.pause } : {}),
      sourceLine: i + 1,
    });
  }
  const sync = (data as { syncOffsetSec?: unknown })?.syncOffsetSec;
  if (sync !== undefined && (typeof sync !== "number" || !Number.isFinite(sync) || Math.abs(sync) > MAX_SYNC_OFFSET_SEC)) {
    return { ok: false, error: `"syncOffsetSec" must be a number of seconds between -${MAX_SYNC_OFFSET_SEC} and ${MAX_SYNC_OFFSET_SEC}.` };
  }
  return { ok: true, lines, ...(typeof sync === "number" && sync !== 0 ? { syncOffsetSec: sync } : {}) };
}

/**
 * Reads a script. One line per spoken line:
 *   [0:12.5 - 0:15] Denny: Good morning! | Bom dia!
 * Timestamps (in square brackets), the speaker and the Portuguese part are optional. The Portuguese may also go on
 * the next line, starting with "PT:". Blank lines and lines starting with "#" are ignored, except "# sync: +0.8",
 * which moves every line of the lesson that many seconds later (negative = earlier) to match the voice. A JSON list
 * of { start, end, speaker, en, pt } (or { syncOffsetSec, lines: [...] }) is accepted too.
 */
export function parseScript(text: string): ParseResult {
  if (text.length > MAX_SCRIPT_CHARS) return { ok: false, error: `The script is too long (over ${MAX_SCRIPT_CHARS.toLocaleString("en")} characters).` };
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return { ok: false, error: "Paste the script first." };
  const result = /^[[{]\s*["{]/.test(trimmed) ? parseJsonScript(trimmed) : parsePlainScript(trimmed);
  if (result.ok && result.lines.length > MAX_TRANSCRIPT_LINES) {
    return { ok: false, error: `Too many lines (${result.lines.length}); the limit is ${MAX_TRANSCRIPT_LINES}.` };
  }
  return result;
}

function parsePlainScript(text: string): ParseResult {
  const lines: DraftLine[] = [];
  let syncOffsetSec = 0;
  for (const [i, rawLine] of text.split(/\r?\n/).entries()) {
    let rest = rawLine.trim();
    if (rest.startsWith("#")) {
      const sync = parseSyncLine(rest);
      if (sync !== null) {
        if (Math.abs(sync) > MAX_SYNC_OFFSET_SEC) return { ok: false, error: `Line ${i + 1}: the sync offset must be between -${MAX_SYNC_OFFSET_SEC} and ${MAX_SYNC_OFFSET_SEC} seconds.` };
        syncOffsetSec = sync;
      }
      continue;
    }
    if (!rest) continue;

    const alone = takePause(rest);
    if (alone.pause && !alone.text) {
      const prev = lines.at(-1);
      if (prev) prev.pause = alone.pause; // "[pause to repeat]" on its own line belongs to the line before
      continue;
    }

    const ptOnly = rest.match(PT_PREFIX);
    if (ptOnly) {
      const prev = lines.at(-1);
      if (!prev) return { ok: false, error: `Line ${i + 1}: a Portuguese line ("PT:") must come after its English line.` };
      const pt = clean(rest.slice(ptOnly[0].length));
      prev.pt = prev.pt ? `${prev.pt} ${pt}` : pt || null;
      continue;
    }

    let startSec: number | null = null;
    let endSec: number | null = null;
    const ts = rest.match(TIMESTAMP);
    if (ts) {
      startSec = parseTime(ts[1]!);
      endSec = ts[2] ? parseTime(ts[2]) : null;
      if (startSec === null || (ts[2] && endSec === null)) return { ok: false, error: `Line ${i + 1}: can't read the time "${ts[0].trim()}".` };
      rest = rest.slice(ts[0].length);
    }

    let speaker: string | null = null;
    const sp = rest.match(SPEAKER);
    if (sp) {
      speaker = sp[1]!.trim();
      rest = rest.slice(sp[0].length);
    }

    const bar = rest.indexOf("|");
    const enPart = takePause(bar >= 0 ? rest.slice(0, bar) : rest);
    const ptPart = bar >= 0 ? takePause(rest.slice(bar + 1)) : null;
    const en = enPart.text;
    const pt = ptPart?.text || null;
    if (!en) return { ok: false, error: `Line ${i + 1} has no English text.` };
    const pause = enPart.pause ?? ptPart?.pause ?? null;
    lines.push({ startSec, endSec, speaker, en, pt, ...(pause ? { pause } : {}), sourceLine: i + 1 });
  }
  if (lines.length === 0) return { ok: false, error: "No lines found in the script." };
  return { ok: true, lines, ...(syncOffsetSec ? { syncOffsetSec } : {}) };
}

// ---------------------------------------------------------------------------
// Timing: exact timestamps where given, estimates (by text length) elsewhere
// ---------------------------------------------------------------------------

const round = (n: number) => Math.round(n * 100) / 100;

/** About how many characters a teacher speaks per second; turns pause lengths into the same unit as line lengths. */
const CHARS_PER_SEC = 15;
/** Quiz pauses in the scripts are "five seconds" / "six seconds each". */
export const ANSWER_PAUSE_SEC = 6;

/**
 * Speaking weight of a line: its English length (with a floor so short lines still get time), plus the listener's
 * pause after it: a repeat pause lasts about as long as the line itself plus a second, a quiz pause about 6 s.
 */
export function weightOf(line: Pick<DraftLine, "en" | "pause">): number {
  const speech = Math.max(12, line.en.length);
  if (line.pause === "repeat") return speech * 2 + CHARS_PER_SEC;
  if (line.pause === "answer") return speech + ANSWER_PAUSE_SEC * CHARS_PER_SEC;
  return speech;
}

/**
 * Turns parsed lines into timed lines that fit the audio. Lines without a start time share the time between the
 * surrounding timestamps (or the start/end of the audio) in proportion to their length. Returns how many lines were estimated.
 */
export function timeLines(
  drafts: readonly DraftLine[],
  audioDurationSec: number,
): { ok: true; lines: TranscriptLine[]; estimated: number } | { ok: false; error: string } {
  if (!(audioDurationSec > 0)) return { ok: false, error: "The lesson's audio length is unknown." };
  if (drafts.length === 0) return { ok: false, error: "No lines found in the script." };

  let lastStart = -1;
  for (const d of drafts) {
    if (d.startSec === null) continue;
    if (d.startSec >= audioDurationSec) {
      return { ok: false, error: `Line ${d.sourceLine} starts at ${formatTime(d.startSec)}, after the audio ends (${formatTime(audioDurationSec)}).` };
    }
    if (d.startSec <= lastStart) return { ok: false, error: `Line ${d.sourceLine}: times must go forward (${formatTime(d.startSec)} is not after the line before).` };
    if (d.endSec !== null && d.endSec <= d.startSec) return { ok: false, error: `Line ${d.sourceLine}: the end time must be after the start time.` };
    lastStart = d.startSec;
  }

  const starts: number[] = new Array(drafts.length);
  const ends: number[] = new Array(drafts.length);
  let estimated = 0;
  // Anchors: indices with a known start; the first line starts at 0 when it has none.
  const anchors = drafts.flatMap((d, i) => (d.startSec !== null ? [i] : []));
  if (anchors[0] !== 0) anchors.unshift(0);

  for (const [a, from] of anchors.entries()) {
    const to = anchors[a + 1] ?? drafts.length; // lines from..to-1 share this window
    const windowStart = drafts[from]!.startSec ?? 0;
    const windowEnd = to < drafts.length ? drafts[to]!.startSec! : audioDurationSec;
    const first = drafts[from]!;
    let cursor = windowStart;
    let i = from;
    // An exact end on the window's first line is kept; the others share what is left.
    if (first.startSec !== null && first.endSec !== null) {
      starts[i] = windowStart;
      ends[i] = Math.min(first.endSec, windowEnd);
      cursor = ends[i]!;
      i++;
    }
    const rest = drafts.slice(i, to);
    const total = rest.reduce((n, d) => n + weightOf(d), 0);
    const span = Math.max(0, windowEnd - cursor);
    for (const d of rest) {
      const isAnchor = i === from && d.startSec !== null;
      if (!isAnchor) estimated++;
      starts[i] = cursor;
      cursor += (span * weightOf(d)) / total;
      ends[i] = d.endSec !== null && isAnchor ? Math.min(d.endSec, windowEnd) : cursor;
      i++;
    }
  }

  const lines = drafts.map((d, i) => ({
    startSec: round(starts[i]!),
    endSec: round(Math.max(starts[i]!, ends[i]!)),
    speaker: d.speaker,
    en: d.en,
    pt: d.pt,
  }));
  return { ok: true, lines, estimated };
}

/**
 * Moves every line by the lesson's sync offset (seconds; positive = later), kept inside the audio and in order.
 * Used for audio whose voice starts later than the script times say (an intro, a slow start).
 */
export function shiftLines(lines: readonly TranscriptLine[], offsetSec: number, audioDurationSec: number): TranscriptLine[] {
  if (!offsetSec) return [...lines];
  const last = Math.max(0, audioDurationSec - 0.01);
  return lines.map((l) => {
    const startSec = round(Math.min(last, Math.max(0, l.startSec + offsetSec)));
    const endSec = round(Math.min(audioDurationSec, Math.max(startSec, l.endSec + offsetSec)));
    return { ...l, startSec, endSec };
  });
}

/** Parse + time in one step (used by the Studio preview and by the save action on the server). */
export function prepareTranscript(text: string, audioDurationSec: number) {
  const parsed = parseScript(text);
  if (!parsed.ok) return parsed;
  const timed = timeLines(parsed.lines, audioDurationSec);
  if (!timed.ok) return timed;
  const syncOffsetSec = parsed.syncOffsetSec ?? 0;
  return { ...timed, lines: shiftLines(timed.lines, syncOffsetSec, audioDurationSec), syncOffsetSec };
}

/** Writes timed lines back as script text, so estimated times can be checked and corrected by hand. */
export function formatScript(lines: readonly TranscriptLine[]): string {
  return lines
    .map((l) => {
      const head = `[${formatTime(l.startSec)} - ${formatTime(l.endSec)}] ${l.speaker ? `${l.speaker}: ` : ""}${l.en}`;
      return l.pt ? `${head} | ${l.pt}` : head;
    })
    .join("\n");
}

/** Short deterministic hash of a transcript (FNV-1a), used as its cache version. */
export function transcriptVersion(lines: readonly TranscriptLine[]): string {
  const text = JSON.stringify(lines);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(36)}-${lines.length}`;
}

// ---------------------------------------------------------------------------
// Attaching transcripts to the airing day (never touches what plays)
// ---------------------------------------------------------------------------

/**
 * Adds `transcripts` (asset id → transcript version) for the assets that air in the day. Segments and audio are
 * returned untouched, so a transcript can never change playback; assets without a transcript are simply absent.
 */
export function attachTranscripts<T extends { segments: readonly Segment[] }>(
  day: T,
  versions: Readonly<Record<string, string>>,
): T & { transcripts: Record<string, string> } {
  const transcripts: Record<string, string> = {};
  for (const seg of day.segments) {
    const v = versions[seg.assetId];
    if (v) transcripts[seg.assetId] = v;
  }
  return { ...day, transcripts };
}

/** Wait before asking again after `failures` failed loads in a row: 2 s, 4 s, 8 s … at most 30 s. */
export function retryDelayMs(failures: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.max(1, Math.min(failures, 10)));
}

/** The next segment today, after `index`, that has a transcript: told to listeners while a quote, phrase or station ID plays. */
export function nextLessonWithTranscript<T extends { assetId: string }>(segments: readonly T[], index: number, transcripts?: Readonly<Record<string, string>>): T | null {
  return segments.find((s, i) => i > index && transcripts?.[s.assetId]) ?? null;
}

// ---------------------------------------------------------------------------
// Display on the player: whole sentences on any screen (CLAUDE.md §18.6). Nothing here changes text or times.
// ---------------------------------------------------------------------------

/** English and Portuguese of one spoken line, as shown together. */
export interface TextPair {
  en: string;
  pt: string | null;
}

const ABBREVIATION = /(?:^|[\s("“])(?:Mr|Mrs|Ms|Dr|Sr|Sra|Dra|St|vs|etc|No|[A-Z])\.$/;

/** Sentences of a text. Joined with one space they are the text again (its spaces apart). */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let open = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    open = open ? `${open} ${word}` : word;
    if (/[.!?…]["”'’)]*$/.test(word) && !ABBREVIATION.test(open) && !/\.[A-Z]\.$/.test(word)) {
      out.push(open);
      open = "";
    }
  }
  if (open) out.push(open);
  return out;
}

/** Lines longer than this are shown sentence by sentence, so each translation stands right under its own English. */
const PAIR_FROM_CHARS = 160;

/**
 * A long line as English and Portuguese sentence pairs. Only when both sides have the same number of sentences of
 * similar length; else the whole line is one pair, so a translation never stands under the wrong sentence.
 */
export function textPairs(en: string, pt: string | null): TextPair[] {
  const whole = [{ en, pt }];
  if (!pt || en.length <= PAIR_FROM_CHARS) return whole;
  const [a, b] = [sentencesOf(en), sentencesOf(pt)];
  if (a.length < 2 || a.length !== b.length) return whole;
  const alike = a.every((s, i) => {
    const ratio = b[i]!.length / s.length;
    return ratio > 0.45 && ratio < 2.2;
  });
  return alike ? a.map((s, i) => ({ en: s, pt: b[i]! })) : whole;
}

/** Text size of a line by everything it shows: the longer, the smaller, so it fits a phone; never too small to read. */
export function textSizeOf(primary: string, secondary: string | null = null): "large" | "medium" | "small" {
  const chars = primary.length + (secondary?.length ?? 0);
  return chars <= 130 ? "large" : chars <= 300 ? "medium" : "small";
}

/** Soft fade at the top and bottom edge of the transcript box: the current line never stands in it. */
export const TRANSCRIPT_FADE_PX = 28;
/** Room kept on the screen for the title above and the player below. */
const NEIGHBOUR_SHARE = 0.66;
const FULL_SHARE = 0.84;
const MIN_BOX_PX = 260;

/** The tallest the box may get on this screen. */
export function maxBoxHeight(viewportPx: number): number {
  return Math.max(MIN_BOX_PX, Math.round(viewportPx * FULL_SHARE));
}

/**
 * Height of the transcript box when line `index` is current: the whole line always, with the lines before and after
 * it when the screen has room. It looks two lines ahead, so the box has grown before a long line starts.
 */
export function transcriptBoxHeight(lineHeights: readonly number[], index: number, viewportPx: number): number {
  const cap = maxBoxHeight(viewportPx);
  const wanted = (i: number) => {
    const own = lineHeights[i];
    if (own === undefined) return 0;
    const all = own + 2 * Math.max(lineHeights[i - 1] ?? 0, lineHeights[i + 1] ?? 0) + 2 * TRANSCRIPT_FADE_PX; // the line stands in the middle
    return Math.max(own + 2 * TRANSCRIPT_FADE_PX, Math.min(all, viewportPx * NEIGHBOUR_SHARE));
  };
  const i = Math.max(0, index);
  return Math.ceil(Math.min(cap, Math.max(MIN_BOX_PX, wanted(i - 1), wanted(i), wanted(i + 1), wanted(i + 2))));
}

/**
 * Where the box scrolls to: the current line in the middle. A line taller than the box is read from its first word to
 * its last while the voice speaks it (`progress` 0–1): it waits at the top, then moves evenly and is at its end early.
 */
export function transcriptScrollTop(line: { top: number; height: number }, boxPx: number, progress: number): number {
  const room = boxPx - 2 * TRANSCRIPT_FADE_PX;
  if (line.height <= room) return Math.max(0, line.top - (boxPx - line.height) / 2);
  const p = Math.min(1, Math.max(0, (progress - 0.12) / 0.74));
  return Math.max(0, line.top - TRANSCRIPT_FADE_PX + p * (line.height - room));
}

/** After the listener scrolls by hand, the text stays put this long, then returns to the current line. */
export const READING_PAUSE_MS = 5000;

/**
 * Whether line i shows its teacher's name: only when the speaker changes (owner rule, 29 Dec 2026). Lines that follow by
 * the same teacher belong to one block under one name; a line without a speaker doesn't end the block.
 */
export function startsSpeakerBlock(lines: readonly Pick<TranscriptLine, "speaker">[], i: number): boolean {
  const name = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
  const own = name(lines[i]?.speaker);
  if (!own) return false;
  for (let k = i - 1; k >= 0; k--) {
    const before = name(lines[k]?.speaker);
    if (before) return before !== own;
  }
  return true;
}
