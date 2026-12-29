// Silences short moments of an MP3 without re-encoding it (CLAUDE.md §29). Every MP3 frame (24–26 ms) carries its own volume
// ("global gain"); only that number is set to zero in the frames of a moment. The file keeps its size, length and every
// other frame bit for bit, so line times stay exact. Pure; plain Node loads this too.

export interface MuteResult {
  bytes: Uint8Array;
  /** Frames silenced and frames in the file. */
  muted: number;
  frames: number;
}

const RATES: Record<number, readonly number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
const KBPS_1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS_2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
/** Samples a decoder adds before the first sound, on top of the encoder's own delay. */
const DECODER_DELAY = 529;

function setBits(b: Uint8Array, at: number, count: number, value: number) {
  for (let i = 0; i < count; i++) {
    const bit = at + i;
    const mask = 0x80 >> (bit & 7);
    if ((value >> (count - 1 - i)) & 1) b[bit >> 3]! |= mask;
    else b[bit >> 3]! &= ~mask;
  }
}

/** Silences the moments [startSec, endSec] (as a browser plays the file). Throws when the file isn't a plain Layer III MP3. */
export function muteMp3(source: Uint8Array, moments: readonly (readonly [number, number])[]): MuteResult {
  const b = Uint8Array.from(source);
  let at = 0;
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) at = 10 + ((b[6]! << 21) | (b[7]! << 14) | (b[8]! << 7) | b[9]!);
  let frames = 0;
  let muted = 0;
  let skipped = 0; // samples a browser leaves out at the start (written in the encoder's info frame)
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff || (b[at + 1]! & 0xe0) !== 0xe0) break; // tags after the audio
    const version = (b[at + 1]! >> 3) & 3;
    const layer = (b[at + 1]! >> 1) & 3;
    const crc = (b[at + 1]! & 1) === 0;
    const rate = RATES[version]?.[(b[at + 2]! >> 2) & 3];
    const kbps = (version === 3 ? KBPS_1 : KBPS_2)[b[at + 2]! >> 4];
    if (layer !== 1 || crc || !rate || !kbps) throw new Error(`unsupported MP3 frame at byte ${at}`);
    const size = Math.floor(((version === 3 ? 144 : 72) * kbps * 1000) / rate) + ((b[at + 2]! >> 1) & 1);
    const mono = b[at + 3]! >> 6 === 3;
    const side = version === 3 ? (mono ? 17 : 32) : mono ? 9 : 17;
    const tag = String.fromCharCode(...b.subarray(at + 4 + side, at + 8 + side));
    if (frames === 0 && skipped === 0 && (tag === "Info" || tag === "Xing")) {
      const lame = at + 4 + side + 120; // flags, frames, bytes, seek table, quality
      const delay = (b[lame + 21]! << 4) | (b[lame + 22]! >> 4);
      skipped = delay + DECODER_DELAY;
      at += size;
      continue; // carries no sound
    }
    const granules = version === 3 ? 2 : 1;
    const channels = mono ? 1 : 2;
    for (let g = 0; g < granules; g++) {
      const from = (frames * granules + g) * 576 - skipped;
      const middle = (from + 288 + 288) / rate; // a granule sounds over its own and the next 576 samples
      if (!moments.some(([s, e]) => middle >= s && middle <= e)) continue;
      const head = version === 3 ? (mono ? 18 : 20) : mono ? 9 : 10;
      const each = version === 3 ? 59 : 63;
      for (let c = 0; c < channels; c++) setBits(b, (at + 4) * 8 + head + (g * channels + c) * each + 21, 8, 0);
      if (g === 0) muted++;
    }
    frames++;
    at += size;
  }
  if (frames < 10) throw new Error("no MP3 audio found");
  return { bytes: b, muted, frames };
}
