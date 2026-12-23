// Times a script on its real audio (CLAUDE.md §21). Pure and free: runs in the owner's browser (in a worker), no speech service.
// 1. voiceRuns: where there is sound that stands out from the background (music bed, rain), and whose voice it is (voice-id.ts).
// 2. alignLines: gives every script line its run(s): spoken length, the teacher who speaks, the fixed silence
//    between lines and the long repeat/answer pauses must all agree; sound effects are skipped.
// 3. exact starts: the first frame of the voice itself, rounded up to 0.1 s so a line never lights before its voice.
// Lines whose evidence doesn't agree are reported as doubtful, for the owner to listen to.

import { soundFrames, whoSpeaks } from "./voice-id.ts";

/** What the audio must be converted to first. */
export const ALIGN_SAMPLE_RATE = 16_000;
const HOP = 160; // 10 ms

export interface AlignLine {
  speaker: string;
  en: string;
  pause: "repeat" | "answer" | null;
  cue?: boolean;
}

export interface VoiceRun {
  start: number;
  end: number;
  peak: number;
  /** How likely it is Denny's voice, Anna's voice or another sound (adds up to 1). */
  who: readonly [number, number, number];
}

export interface AlignedLine {
  startSec: number;
  /** Why this line should be listened to; empty = every check agrees. */
  doubts: string[];
  /** For a doubtful line: other moments a voice starts nearby, so the owner can pick the right one. */
  options: number[];
}

export interface Alignment {
  lines: AlignedLine[];
  /** Usual difference between a line's length in the audio and in the script (0.05 = 5%). High = another recording. */
  lengthError: number;
}

/** Loudness every 10 ms, without the lowest frequencies. */
export function loudness(x: Int16Array): Float32Array {
  const a = Math.exp((-2 * Math.PI * 140) / ALIGN_SAMPLE_RATE);
  let [p1, o1, p2, o2] = [0, 0, 0, 0];
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    const h = a * (o1 + v - p1);
    p1 = v;
    o1 = h;
    const g = a * (o2 + h - p2);
    p2 = h;
    o2 = g;
    y[i] = g;
  }
  const n = Math.max(0, Math.floor(x.length / HOP) - 2);
  const e = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (let j = k * HOP; j < k * HOP + 2 * HOP; j++) s += y[j]! * y[j]!;
    e[k] = Math.sqrt(s / (2 * HOP));
  }
  return e;
}

/** Sliding minimum or maximum over [k - before, k + after]. */
function sliding(v: Float32Array, before: number, after: number, max: boolean): Float32Array {
  const out = new Float32Array(v.length);
  const queue: number[] = [];
  let head = 0;
  let r = 0;
  for (let k = 0; k < v.length; k++) {
    for (; r < Math.min(v.length, k + after + 1); r++) {
      while (queue.length > head && (max ? v[queue[queue.length - 1]!]! <= v[r]! : v[queue[queue.length - 1]!]! >= v[r]!)) queue.pop();
      queue.push(r);
    }
    while (queue[head]! < k - before) head++;
    out[k] = v[queue[head]!]!;
  }
  return out;
}

/** An effect that runs straight into a voice, with no silence: [its last step, the voice's first step], or null. */
function effectEnd(a: number, b: number, e: Float32Array, frames: Float32Array): [number, number] | null {
  if (b - a < 60) return null;
  const other = (k: number) => whoSpeaks(frames, k / 100, (k + 30) / 100)[2];
  if (other(a) < 0.6) return null;
  for (let k = a + 5; k + 40 <= b; k += 5) {
    if (other(k) > 0.35 || other(k + 5) > 0.35 || other(k + 10) > 0.35) continue;
    // The quietest moment around the change, then the first clear rise after it.
    let low = Math.max(a + 5, k - 10);
    for (let j = low; j <= k + 20; j++) if (e[j]! < e[low]!) low = j;
    let up = low + 1;
    while (up < low + 30 && !(e[up]! > 1.8 * e[low]! && e[up]! > 420)) up++;
    return up < low + 30 && b - up > 15 ? [low - 1, up] : null;
  }
  return null;
}

/** Runs of sound that stand clearly above the background around them, split by at least 0.2 s without it. */
export function voiceRuns(e: Float32Array, frames: Float32Array): VoiceRun[] {
  // The background: the quietest 0.3 s within about 1.3 s (its peak level).
  const floor = sliding(sliding(e, 29, 0, true), 100, 129, false);
  const runs: [number, number][] = [];
  let start = -1;
  let last = -1;
  for (let k = 0; k < e.length; k++) {
    if (e[k]! < Math.max(260, 1.55 * Math.min(1700, floor[k]!))) continue;
    if (start < 0) start = k;
    else if (k - last > 20) {
      runs.push([start, last]);
      start = k;
    }
    last = k;
  }
  if (start >= 0) runs.push([start, last]);
  return runs
    .filter(([a, b]) => b - a >= 5)
    .flatMap(([a, b]) => {
      const cut = effectEnd(a, b, e, frames);
      return cut ? [[a, cut[0]] as const, [cut[1], b] as const] : [[a, b] as const];
    })
    .map(([a, b]) => {
      const before = Array.from(e.slice(Math.max(0, a - 40), Math.max(1, a - 13))).sort((p, q) => p - q);
      const quiet = Math.max(110, 1.3 * (before[Math.floor(before.length * 0.8)] ?? 0));
      let from = a;
      while (from > 0 && a - from < 12 && e[from - 1]! > quiet) from--;
      let peak = 0;
      for (let k = a; k <= b; k++) peak = Math.max(peak, e[k]!);
      return { start: from / 100, end: (b + 2) / 100, peak, who: whoSpeaks(frames, from / 100, (b + 2) / 100) };
    });
}

const isLow = (line: AlignLine) => line.speaker.startsWith("Professor");

/** Seconds a teacher needs for a line: letters, sentence ends, commas (fitted on 420 lessons). */
export function spokenLength(line: AlignLine): number {
  const letters = line.en.replace(/[^\p{L}\p{N}]/gu, "").length;
  const stops = (line.en.match(/[.!?:;](?=\s|$)|\.\.\./g) ?? []).length;
  const commas = (line.en.match(/,/g) ?? []).length;
  return isLow(line) ? 0.0692 * letters + 0.408 * stops + 0.174 * commas - 0.027 : 0.0693 * letters + 0.427 * stops + 0.165 * commas - 0.018;
}

/** How much each kind of disagreement costs (tuned on half of the proven lessons, checked on the other half; §21). */
export const WEIGHTS = {
  otherSkip: 0.906,
  skip: 5.84,
  skipPerSec: 23,
  quietSkip: 4.68,
  gapFree: 0.339,
  gapSlope: 7.83,
  gapMax: 2.61,
  holeBelow: 1,
  hole: 5.64,
  holeSlope: 8.23,
  length: 0.0395,
  lengthBase: 0.265,
  lengthMax: 2280,
  wrongVoice: 2.15,
  wrongMax: 4.35,
  otherStart: 12,
};

/** Right scripts stay below this (0.02–0.12 on 573 lessons); above it the script probably belongs to another recording. */
export const LENGTH_ERROR_MAX = 0.13;

/** A line lights at the first 0.1 s that is not before its voice. */
const lightAt = (step: number) => Math.ceil(step / 10 + 0.3 - 1e-6) / 10;

/** A second-best start this close to the best one makes a line doubtful. */
const SURE = 4;

interface Pick {
  first: number;
  last: number;
}

/** The cheapest way to give every line one or more runs, in order (dynamic programming). `usual` = the usual silence between lines. */
export function fit(lines: readonly AlignLine[], runs: readonly VoiceRun[], usual: number | null, w = WEIGHTS, not: { line: number; runs: ReadonlySet<number> } | null = null): { picks: Pick[]; cost: number } | null {
  const [n, m] = [lines.length, runs.length];
  const length = lines.map(spokenLength);
  // Leaving out a run is cheap when it is another sound (an effect) or faint, dear when it is a teacher's voice.
  const skip = runs.map((r) => {
    const voice = 1 - r.who[2];
    const dear = w.otherSkip + voice * (w.skip + w.skipPerSec * (r.end - r.start));
    return r.peak < 1200 ? Math.min(dear, w.quietSkip + 0.4 * dear) : dear;
  });
  // How badly a run fits each teacher.
  const misfit = [0, 1].map((t) => runs.map((r) => (r.end - r.start) * Math.min(w.wrongMax, -Math.log(0.02 + 0.98 * r.who[t]!))));
  const from = Array.from({ length: n + 1 }, () => new Int32Array(m + 1).fill(-1));
  const back = Array.from({ length: n + 1 }, () => new Int32Array(m + 1).fill(-1));
  // The longest silence inside one line: a little less than the usual silence between lines.
  const most = usual === null ? 0.72 : Math.min(0.72, usual - w.holeBelow);
  // before[j] = cheapest cost with the first lines placed and runs up to j used or skipped; usedTo[j] = the last used run + 1
  let before = new Float64Array(m + 1);
  let usedTo = new Int32Array(m + 1);
  for (let j = 0; j < m; j++) before[j + 1] = before[j]! + skip[j]!;
  for (let i = 1; i <= n; i++) {
    const line = lines[i - 1]!;
    const pauseBefore = lines[i - 2]?.pause ?? null;
    const want = length[i - 1]!;
    const fits = misfit[isLow(line) ? 0 : 1]!;
    const here = new Float64Array(m + 1).fill(Infinity);
    for (let a = 0; a < m; a++) {
      if (before[a] === Infinity || (not?.line === i - 1 && not.runs.has(a))) continue;
      const k = usedTo[a]!;
      const gap = k ? runs[a]!.start - runs[k - 1]!.end : 9;
      const near = a ? runs[a]!.start - runs[a - 1]!.end : 9;
      let gapCost = near < 0.36 ? 6 + 20 * (0.36 - near) : 0;
      if (i > 1) {
        if (pauseBefore) gapCost += gap < 1.8 ? 8 + 6 * (1.8 - gap) : 0;
        else {
          const silence = usual !== null && k < a ? near : gap; // after a skipped effect: the silence after the effect
          gapCost += silence > 1.9 ? Math.min(12, 2 + 4 * (silence - 1.9)) : 0;
          if (usual !== null) gapCost += Math.min(w.gapMax, w.gapSlope * Math.max(0, Math.abs(silence - usual) - w.gapFree));
        }
      }
      let inside = w.otherStart * runs[a]!.who[2];
      let wrongVoice = 0;
      for (let b = a; b < m; b++) {
        const r = runs[b]!;
        if (b > a) {
          const hole = r.start - runs[b - 1]!.end;
          inside += hole > most ? w.hole + w.holeSlope * (hole - most) : 0;
        }
        const d = r.end - runs[a]!.start;
        if (d > want * 1.7 + (line.pause ? 6 : 1.2)) break;
        wrongVoice += fits[b]!;
        const z = (d - want) / (w.length * want + w.lengthBase);
        const cost = before[a]! + 0.5 * Math.min(z * z, line.pause && z > 0 ? 14 : w.lengthMax) + gapCost + inside + w.wrongVoice * wrongVoice;
        if (cost < here[b + 1]!) {
          here[b + 1] = cost;
          from[i]![b + 1] = a;
          back[i]![b + 1] = k;
        }
      }
    }
    const next = new Float64Array(m + 1);
    const nextTo = new Int32Array(m + 1);
    let best = Infinity;
    let at = 0;
    for (let j = 0; j <= m; j++) {
      if (j) best += skip[j - 1]!;
      if (here[j]! < best) {
        best = here[j]!;
        at = j;
      }
      next[j] = best;
      nextTo[j] = at;
    }
    before = next;
    usedTo = nextTo;
  }
  if (before[m] === Infinity) return null;
  const picks: Pick[] = [];
  let j = usedTo[m]!;
  for (let i = n; i >= 1; i--) {
    picks.unshift({ first: from[i]![j]!, last: j - 1 });
    j = back[i]![j]!;
  }
  return { picks, cost: before[m]! };
}

const median = (v: readonly number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];

/**
 * How sure each line's start is: the extra cost of the best solution in which that line starts somewhere else. Lines far
 * away can't change, so only the neighbourhood is solved again.
 */
function secondBest(lines: readonly AlignLine[], runs: readonly VoiceRun[], usual: number, picks: readonly Pick[]): number[] {
  const AROUND = 4;
  return picks.map((p, i) => {
    const [from, to] = [Math.max(0, i - AROUND), Math.min(lines.length, i + AROUND + 1)];
    const first = picks[from]!.first;
    const end = picks[to]?.first ?? runs.length;
    const [part, near] = [lines.slice(from, to), runs.slice(first, end)];
    const at = runs[p.first]!.start;
    const banned = new Set(near.flatMap((r, k) => (Math.abs(r.start - at) < 0.2 ? [k] : [])));
    const best = fit(part, near, usual);
    const other = fit(part, near, usual, WEIGHTS, { line: i - from, runs: banned });
    return best && other ? other.cost - best.cost : 99;
  });
}

/** Gives every line the moment its voice starts, or null when the script can't fit this audio at all. */
export function alignLines(lines: readonly AlignLine[], x: Int16Array): Alignment | null {
  const e = loudness(x);
  const frames = soundFrames(x);
  return alignRuns(lines, voiceRuns(e, frames), e, frames);
}

/** The same, from the runs and the loudness already measured. */
export function alignRuns(lines: readonly AlignLine[], runs: readonly VoiceRun[], e: Float32Array, frames: Float32Array): Alignment | null {
  if (lines.length === 0) return null;
  const gapsOf = (p: readonly Pick[]) => p.map((q, i) => (i ? runs[q.first]!.start - runs[p[i - 1]!.last]!.end : 0));
  let found = fit(lines, runs, null);
  if (!found) return null;
  // The recordings keep the same silence between lines: measure it, then use it to choose between similar solutions.
  const usual = median(gapsOf(found.picks).filter((_g, i) => i > 0 && !lines[i - 1]!.pause)) ?? 0.7;
  found = fit(lines, runs, usual) ?? found;
  const { picks } = found;
  const margins = secondBest(lines, runs, usual, picks);
  const gaps = gapsOf(picks);

  const out: AlignedLine[] = picks.map((p, i) => {
    const line = lines[i]!;
    const [a, b] = [runs[p.first]!, runs[p.last]!];
    const doubts: string[] = [];
    const mine = isLow(line) ? 0 : 1;
    const share = [0, 0, 0];
    for (const r of runs.slice(p.first, p.last + 1)) r.who.forEach((v, t) => (share[t]! += v * (r.end - r.start)));
    if (share[2]! > share[mine]!) doubts.push("little voice found");
    else if (share[1 - mine]! > share[mine]!) doubts.push("sounds like the other teacher");
    if (a.who[2] > 0.5) doubts.push("starts with another sound");
    const want = spokenLength(line);
    const d = b.end - a.start;
    if (Math.abs(d - want) > 0.22 * want + 0.45) doubts.push(d > want ? "longer than the text" : "shorter than the text");
    if (i > 0) {
      if (lines[i - 1]!.pause) {
        if (gaps[i]! < 1.6) doubts.push("short pause before it");
      } else if (gaps[i]! < usual - 0.22 || gaps[i]! > usual + 0.5) doubts.push("unusual silence before it");
    }
    if (p.first - (picks[i - 1]?.last ?? -1) > 1 && runs.slice((picks[i - 1]?.last ?? -1) + 1, p.first).some((r) => r.who[2] < 0.5 && r.peak > 900 && r.end - r.start > 0.25)) doubts.push("a voice before it that is not in the script");

    // The voice itself: past a faint breath or the tail of an effect at the beginning of the run.
    const start = Math.round(a.start * 100);
    const stop = Math.min(start + 250, picks[i + 1] ? Math.round(runs[picks[i + 1]!.first]!.start * 100) - 20 : e.length, e.length);
    const loud = Array.from(e.slice(start, Math.max(start + 1, stop))).sort((p1, p2) => p2 - p1);
    const enough = Math.max(420, 0.12 * (loud[Math.floor(loud.length * 0.1)] ?? 0));
    let k = start;
    while (k < start + 200 && !(e[k]! >= enough && e[k + 1]! >= enough && e[k + 2]! >= enough)) k++;
    const exact = k < start + 200 && k - start >= 6 ? k : start;
    if (exact - start > 30) doubts.push("faint sound at its start");
    if (margins[i]! < SURE) doubts.push("it could also start at another sound");
    if (whoSpeaks(frames, exact / 100, exact / 100 + 0.3)[isLow(line) ? 0 : 1] < 0.3 && !doubts.length) doubts.push("its first sound isn't clearly the teacher's voice");
    const [low, high] = [picks[i - 1] ? runs[picks[i - 1]!.first]!.start + 0.3 : -1, picks[i + 1] ? runs[picks[i + 1]!.first]!.start - 0.3 : Infinity];
    const startSec = lightAt(exact);
    const options = doubts.length
      ? runs
          .filter((r) => r.start > low && r.start < high && r.who[2] < 0.8)
          .map((r) => lightAt(Math.round(r.start * 100)))
          .filter((at) => Math.abs(at - startSec) > 0.15)
          .sort((p1, p2) => Math.abs(p1 - startSec) - Math.abs(p2 - startSec))
          .slice(0, 5)
          .sort((p1, p2) => p1 - p2)
      : [];
    return { startSec, doubts, options };
  });

  // Published times: rounded up to 0.1 s (never before the voice), one step later if a sound starts right after.
  const starts = [...runs.map((r) => r.start), ...out.map((l) => l.startSec)];
  let last = -1;
  for (const l of out) {
    let t = Math.ceil(l.startSec * 10 - 1e-6) / 10;
    if (starts.some((s) => s > t + 1e-6 && s < t + 0.07)) t = Math.round(t * 10 + 1) / 10;
    if (t <= last) t = Math.round(last * 10 + 1) / 10;
    l.startSec = last = t;
  }
  const lengthError = median(picks.map((p, i) => Math.abs(Math.log((runs[p.last]!.end - runs[p.first]!.start) / Math.max(0.3, spokenLength(lines[i]!)))))) ?? 1;
  return { lines: out, lengthError };
}
