// Splits a script PDF into lessons (CLAUDE.md §21). Pure: takes the printed lines from lib/pdf-text.ts.
// Every lesson starts with its title and a line such as "Beginner (A1) • Week 3 Monday Viral Audio Drama • …"; speakers are
// "Professor Denny:" and "Teacher Anna:"; [SFX…], [Foley…] and [BGM…] are sound cues; [pause to repeat/answer] are pauses.
import type { PdfLine } from "./pdf-text.ts";
import { LEVELS, WEEKDAYS, WEEKDAY_LABELS, type Level, type Weekday } from "./scheduler.ts";
import type { TranscriptPause } from "./transcript.ts";

export interface ScriptLine {
  speaker: string;
  en: string;
  pause: TranscriptPause | null;
  /** A sound effect or music cue printed just before this line. */
  cue: boolean;
}

export interface ScriptLesson {
  title: string;
  level: Level;
  /** null = the PDF doesn't say. */
  weekday: Weekday | null;
  week: number | null;
  /** The MP3 named in the PDF, when it names one. */
  audio: string | null;
  page: number;
  lines: ScriptLine[];
}

export interface SplitResult {
  lessons: ScriptLesson[];
  /** Things the owner should know, e.g. text that belongs to no speaker. */
  warnings: string[];
}

const LEVEL_NAME = "(Beginner|Elementary|Intermediate|Advanced)";
const HEAD = new RegExp(`^${LEVEL_NAME} \\([ABC12–-]+\\)`);
/** "The Future of Work - Advanced (C1-C2) - Thursday Extra" */
const HEAD_AFTER_TITLE = new RegExp(`^(.+?) [-–—] ${LEVEL_NAME} \\([ABC12–-]+\\)`);
/** "Advanced Ocean Conservation", with "Professor Denny English Radio - Saturday Extra (C1-C2)" under it. */
const TITLE_WITH_LEVEL = new RegExp(`^${LEVEL_NAME} (.+)$`);
const STATION_LINE = /^Professor Denny English Radio - .*\([ABC12–-]+\)$/;
/** The page heading of the oldest scripts: "Professor Denny English Radio Health Habits — Intermediate (B1–B2)". */
const PAGE_HEAD = new RegExp(`^Professor Denny English Radio .+ — ${LEVEL_NAME} \\([ABC12–-]+\\)$`);
const STATION = /^Professor Denny English Radio$/i;
const FOOTER = /^Professor Denny English Radio\b.*Complete Audio Script.*\d+$/i;
const CLOSING = /^(Thank you for learning with Professor Denny English Radio|— End of script —|(\(c\)|©) Professor Denny English Radio)/;
const SPOKEN = /^(Professor Denny|Teacher Anna): ?(.*)$/;
const CUE = /^\[(SFX|Foley|BGM)\b/i;
/** Older scripts write the pause at the end of the spoken line. */
const PAUSE_AT_END = /\s*\[\s*(repeat|pause to repeat|pause to answer|pause: answer out loud)\s*\]$/i;
/**
 * What a line that is only a pause mark means: "[pause to repeat]", "[R: repeat pause…]", "pause: quiz pause (5s)"… or "short",
 * a breath such as "[0.35s]". null = not a pause mark.
 */
function pauseMark(text: string): TranscriptPause | "short" | null {
  const t = text.replace(/^pause:\s*(?=\[|\w+ pause|pause)/i, "").replace(/^\[|\]$/g, "").trim();
  if (/^(R:|repeat$|pause to repeat$|repeat pause\b)/i.test(t)) return "repeat";
  if (/^(pause to answer|pause: answer out loud|quiz pause.*|[3-9]s)$/i.test(t)) return "answer";
  return /^([\d.]+s|pause \([\d.]+s\))$/i.test(t) ? "short" : null;
}

const levelOf = (name: string) => LEVELS.find((l) => l === name.toLowerCase())!;

export function splitScripts(printed: readonly PdfLine[]): SplitResult {
  const lines = printed.filter((l) => !FOOTER.test(l.text) && !PAGE_HEAD.test(l.text) && !/^(Beginner|Elementary|Intermediate|Advanced) .+ \(continued\)$/.test(l.text));
  const starts: { at: number; from: number; title: string; level: Level }[] = [];
  for (const [i, l] of lines.entries()) {
    // A catalogue row also starts with a level; a script's heading is followed by speech before the next heading.
    const after = HEAD_AFTER_TITLE.exec(l.text);
    if (after && !SPOKEN.test(l.text) && l.size > 11.5) {
      starts.push({ at: i, from: i, title: after[1]!, level: levelOf(after[2]!) });
      continue;
    }
    const named = TITLE_WITH_LEVEL.exec(l.text);
    if (named && STATION_LINE.test(lines[i + 1]?.text ?? "")) {
      starts.push({ at: i, from: i, title: named[2]!, level: levelOf(named[1]!) });
      continue;
    }
    const head = HEAD.exec(l.text);
    if (!head) continue;
    const title: string[] = [];
    let from = i;
    while (from > 0 && title.length < 5 && lines[from - 1]!.size > l.size + 2 && !STATION.test(lines[from - 1]!.text)) title.unshift(lines[--from]!.text);
    if (title.length) starts.push({ at: i, from, title: title.join(" "), level: levelOf(head[1]!) });
  }

  const warnings: string[] = [];
  const lessons: ScriptLesson[] = [];
  for (const [k, s] of starts.entries()) {
    const end = starts[k + 1]?.from ?? lines.length;
    const body = lines.slice(s.at, end);
    const speechAt = body.findIndex((l) => SPOKEN.test(l.text) || CUE.test(l.text));
    if (speechAt < 0) continue; // a catalogue or cover page
    const head = body.slice(0, speechAt).map((l) => l.text).join(" ");
    const info = head.split(/How to use this script/)[0]!;
    const lesson: ScriptLesson = {
      title: s.title.replace(/\s+/g, " ").trim(),
      level: s.level,
      weekday: WEEKDAYS.find((d) => new RegExp(`\\b${WEEKDAY_LABELS[d]}\\b`).test(info.replace(s.title, ""))) ?? null,
      week: Number(/\bWeek ([1-4])\b/.exec(info)?.[1]) || null,
      audio: /Audio(?:: | lesson )(\S+\.mp3)/.exec(info)?.[1] ?? null,
      page: lines[s.at]!.page,
      lines: [],
    };
    let current: ScriptLine | null = null;
    let cue = false;
    for (let i = speechAt; i < body.length; i++) {
      const text = body[i]!.text;
      if (CLOSING.test(text) || STATION.test(text)) break;
      const spoken = SPOKEN.exec(text);
      if (spoken) {
        current = { speaker: spoken[1]!, en: spoken[2]!, pause: null, cue };
        lesson.lines.push(current);
        cue = false;
        continue;
      }
      const pause = pauseMark(text);
      if (pause) {
        const last = lesson.lines.at(-1);
        if (last && pause !== "short") last.pause = pause;
        current = null;
        continue;
      }
      if (CUE.test(text)) {
        for (let whole = text; !whole.endsWith("]") && i + 1 < body.length && !SPOKEN.test(body[i + 1]!.text); ) whole = body[++i]!.text;
        cue = true;
        current = null;
        continue;
      }
      if (current) current.en += (/[^-]-$/.test(current.en) ? "" : " ") + text;
      else warnings.push(`Page ${body[i]!.page}, "${lesson.title}": text without a speaker was left out: "${text.slice(0, 80)}"`);
    }
    for (const l of lesson.lines) {
      l.en = l.en.replace(/\s+/g, " ").trim();
      const pause = PAUSE_AT_END.exec(l.en);
      if (pause) {
        l.pause = /repeat/i.test(pause[1]!) ? "repeat" : "answer";
        l.en = l.en.slice(0, pause.index).trim();
      }
    }
    lesson.lines = lesson.lines.filter((l) => l.en);
    if (lesson.lines.length) lessons.push(lesson);
  }
  return { lessons, warnings };
}
