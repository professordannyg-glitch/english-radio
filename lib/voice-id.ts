// Tells Professor Denny's voice, Teacher Anna's voice and other sounds apart (CLAUDE.md §21). Pure, free, no service: a table of
// numbers (voice-id-model.ts) learned once from proven lessons compares the colour of the sound.
import { FEATURE_MEAN, FEATURE_SPREAD, VOICE_WEIGHTS } from "./voice-id-model.ts";

export const BANDS = 24;
/** One frame every 20 ms. */
export const FRAME_SEC = 0.02;
const HOP = 320;
const SIZE = 512;

const re = new Float64Array(SIZE);
const im = new Float64Array(SIZE);
const hann = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
const cos = Float64Array.from({ length: SIZE / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / SIZE));
const sin = Float64Array.from({ length: SIZE / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / SIZE));

function fft(): void {
  for (let i = 1, j = 0; i < SIZE; i++) {
    let bit = SIZE >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j]!, re[i]!];
  }
  im.fill(0);
  for (let len = 2; len <= SIZE; len <<= 1) {
    const step = SIZE / len;
    for (let i = 0; i < SIZE; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const [c, s] = [cos[k * step]!, sin[k * step]!];
        const [a, b] = [i + k, i + k + len / 2];
        const x = re[b]! * c - im[b]! * s;
        const y = re[b]! * s + im[b]! * c;
        re[b] = re[a]! - x;
        im[b] = im[a]! - y;
        re[a] = re[a]! + x;
        im[a] = im[a]! + y;
      }
    }
  }
}

const mel = (hz: number) => 2595 * Math.log10(1 + hz / 700);
const edges = Array.from({ length: BANDS + 2 }, (_, i) => ((700 * (10 ** ((mel(80) + ((mel(7600) - mel(80)) * i) / (BANDS + 1)) / 2595) - 1)) * SIZE) / 16_000);
const filters = Array.from({ length: BANDS }, (_, b) => {
  const [lo, mid, hi] = [edges[b]!, edges[b + 1]!, edges[b + 2]!];
  const out: [number, number][] = [];
  for (let k = Math.ceil(lo); k <= hi; k++) out.push([k, k <= mid ? (k - lo) / (mid - lo || 1) : (hi - k) / (hi - mid || 1)]);
  return out;
});

/** The colour of the sound (natural-log energy in 24 bands) every 20 ms, one row after another. */
export function soundFrames(x: Int16Array): Float32Array {
  const n = Math.max(0, Math.floor((x.length - SIZE) / HOP));
  const out = new Float32Array(n * BANDS);
  for (let f = 0; f < n; f++) {
    for (let i = 0; i < SIZE; i++) re[i] = x[f * HOP + i]! * hann[i]!;
    fft();
    for (let b = 0; b < BANDS; b++) {
      let s = 1000;
      for (const [k, w] of filters[b]!) s += w * (re[k]! * re[k]! + im[k]! * im[k]!);
      out[f * BANDS + b] = Math.log(s);
    }
  }
  return out;
}

export const FEATURES = 3 * BANDS + 2;

/** One stretch of sound as numbers: average colour, how much it varies, how fast it changes. Loudness itself is left out. */
export function describe(frames: Float32Array, startSec: number, endSec: number): Float64Array | null {
  const a = Math.max(0, Math.round(startSec / FRAME_SEC));
  const z = Math.min(frames.length / BANDS, Math.max(a + 3, Math.round(endSec / FRAME_SEC)));
  if (z - a < 3) return null;
  const level = new Float64Array(z - a);
  let top = -Infinity;
  for (let f = a; f < z; f++) {
    let s = 0;
    for (let b = 0; b < BANDS; b++) s += frames[f * BANDS + b]!;
    level[f - a] = s / BANDS;
    top = Math.max(top, s / BANDS);
  }
  const mean = new Float64Array(BANDS);
  const square = new Float64Array(BANDS);
  const change = new Float64Array(BANDS);
  let n = 0;
  let m = 0;
  let quiet = 0;
  for (let f = a; f < z; f++) {
    if (level[f - a]! < top - 4) {
      quiet++;
      continue;
    }
    n++;
    for (let b = 0; b < BANDS; b++) {
      const v = frames[f * BANDS + b]! - level[f - a]!;
      mean[b]! += v;
      square[b]! += v * v;
    }
    if (f + 2 < z && level[f + 2 - a]! >= top - 4) {
      m++;
      for (let b = 0; b < BANDS; b++) change[b]! += Math.abs(frames[(f + 2) * BANDS + b]! - frames[f * BANDS + b]!);
    }
  }
  const out = new Float64Array(FEATURES);
  for (let b = 0; b < BANDS; b++) {
    const avg = mean[b]! / n;
    out[b] = avg;
    out[BANDS + b] = Math.sqrt(Math.max(0, square[b]! / n - avg * avg));
    out[2 * BANDS + b] = m ? change[b]! / m : 0;
  }
  out[3 * BANDS] = Math.min(3, (z - a) * FRAME_SEC);
  out[3 * BANDS + 1] = quiet / (z - a);
  return out;
}

/** How likely a stretch is Denny, Anna or another sound (adds up to 1). */
export function whoSpeaks(frames: Float32Array, startSec: number, endSec: number): [denny: number, anna: number, other: number] {
  const f = describe(frames, startSec, endSec);
  if (!f) return [1 / 3, 1 / 3, 1 / 3];
  const scores = VOICE_WEIGHTS.map((w) => {
    let s = w[FEATURES]!;
    for (let i = 0; i < FEATURES; i++) s += w[i]! * Math.max(-5, Math.min(5, (f[i]! - FEATURE_MEAN[i]!) / FEATURE_SPREAD[i]!));
    return s;
  });
  const top = Math.max(...scores);
  const e = scores.map((s) => Math.exp(s - top));
  const sum = e[0]! + e[1]! + e[2]!;
  return [e[0]! / sum, e[1]! / sum, e[2]! / sum];
}
