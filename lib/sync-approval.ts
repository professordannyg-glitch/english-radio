// Corrections the owner makes while listening to a lesson's sync (CLAUDE.md §21). Pure.
import { formatTime, parseSyncLine, MAX_SYNC_OFFSET_SEC } from "./transcript.ts";

const round = (sec: number) => Math.round(sec * 10) / 10;

/** The "# sync: +0.8" offset written in a script (0 when there is none). */
export function scriptOffset(source: string): number {
  let found = 0;
  for (const line of source.split(/\r?\n/)) found = parseSyncLine(line) ?? found;
  return found;
}

/** The script with one line starting at another moment of the audio and/or everything moved by some seconds. */
export function retimeScript(
  source: string,
  change: { line?: { index: number; startSec: number }; moveSec?: number },
): { ok: true; source: string } | { ok: false; error: string } {
  if (/^\s*[[{]\s*["{\n]/.test(source)) return { ok: false, error: "This script is a JSON list: correct its times in the editor." };
  const offset = scriptOffset(source);
  const lines = source.split(/\r?\n/);
  if (change.line) {
    let n = -1;
    const at = lines.findIndex((l) => {
      const t = l.trim();
      if (t && !t.startsWith("#") && !/^PT\s*:/i.test(t)) n++;
      return n === change.line!.index;
    });
    if (at < 0) return { ok: false, error: "That line isn't in the script any more. Reload the page." };
    const spoken = lines[at]!.trim().replace(/^\[\s*[\d:.,]+(?:\s*[-–]\s*[\d:.,]+)?\s*\]\s*/, "");
    // The script's own offset is added again when it is read, so it is taken off here.
    lines[at] = `[${formatTime(Math.max(0, round(change.line.startSec - offset)))}] ${spoken}`;
  }
  if (change.moveSec) {
    const next = round(offset + change.moveSec);
    if (Math.abs(next) > MAX_SYNC_OFFSET_SEC) return { ok: false, error: `The offset can be at most ${MAX_SYNC_OFFSET_SEC} seconds.` };
    const rest = lines.filter((l) => parseSyncLine(l) === null);
    if (next !== 0) rest.unshift(`# sync: ${next > 0 ? "+" : ""}${next}`);
    return { ok: true, source: rest.join("\n") };
  }
  return { ok: true, source: lines.join("\n") };
}

export interface DoubtRow {
  line: number;
  startSec: number;
  en: string;
  why: string;
  options: number[];
}

/** The lines to check by ear, with their text and time. */
export function doubtRows(lines: readonly { startSec: number; en: string }[], doubts: readonly { line: number; why: string; options?: number[] }[]): DoubtRow[] {
  return doubts.flatMap((d) => {
    const l = lines[d.line];
    return l ? [{ line: d.line, startSec: l.startSec, en: l.en, why: d.why, options: d.options ?? [] }] : [];
  });
}
