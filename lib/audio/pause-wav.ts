// The soft sound under the pauses between lessons and fillers (§28.6): one calm chord that swells and fades. Made by code,
// from nothing but sine waves: no recording, no melody, no copyright.
import { silentWav } from "@/lib/audio/silent-wav";

/** C major with a ninth. Every note breathes at its own slow pace, so the chord never sounds like a fixed tone. */
const NOTES = [
  { hz: 130.81, level: 0.5, breathSec: 11 },
  { hz: 196.0, level: 0.7, breathSec: 13 },
  { hz: 261.63, level: 1, breathSec: 9 },
  { hz: 329.63, level: 0.7, breathSec: 7 },
  { hz: 392.0, level: 0.5, breathSec: 10 },
  { hz: 587.33, level: 0.18, breathSec: 6 },
];
const PEAK = 0.17; // about 12 dB under the voices: heard on a phone, never in the way
/** The sound starts and ends at silence, so repeating the file is one more slow breath, never a click. */
const SWELL_SEC = 4;

export function pauseWav(totalSec: number, sampleRate = 16_000): Uint8Array {
  const buf = silentWav(totalSec, sampleRate);
  const view = new DataView(buf.buffer);
  const samples = (buf.length - 44) / 2;
  const loudest = NOTES.reduce((n, x) => n + x.level, 0);
  for (let i = 0; i < samples; i++) {
    const t = i / sampleRate;
    const edge = Math.min(1, t / SWELL_SEC, (totalSec - t) / SWELL_SEC);
    const swell = 0.5 - 0.5 * Math.cos(Math.PI * edge);
    let v = 0;
    for (const [k, n] of NOTES.entries()) {
      const breath = 0.7 + 0.3 * Math.sin((2 * Math.PI * t) / n.breathSec + k);
      // Two copies a hair apart make it warm instead of electronic.
      v += n.level * breath * 0.5 * (Math.sin(2 * Math.PI * n.hz * t) + Math.sin(2 * Math.PI * n.hz * 1.0015 * t));
    }
    view.setInt16(44 + i * 2, Math.round((v / loudest) * swell * PEAK * 32767), true);
  }
  return buf;
}
