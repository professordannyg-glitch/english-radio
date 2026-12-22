// The station chime for the live time announcement (§20): three soft bell notes, then silence while the player speaks.
import { silentWav } from "@/lib/audio/silent-wav";

/** Falling C major: the last note has faded before the voice starts (TIME_VOICE_AT_SEC). */
const NOTES = [
  { hz: 783.99, atSec: 0.1 },
  { hz: 659.25, atSec: 0.6 },
  { hz: 523.25, atSec: 1.1 },
];
const PEAK = 0.16; // soft: about 16 dB under full scale
const NOTE_SEC = 1.3;

export function chimeWav(totalSec: number, sampleRate = 16_000): Uint8Array {
  const buf = silentWav(totalSec, sampleRate);
  const view = new DataView(buf.buffer);
  const samples = (buf.length - 44) / 2;
  for (let i = 0; i < samples; i++) {
    const t = i / sampleRate;
    let v = 0;
    for (const n of NOTES) {
      const x = t - n.atSec;
      if (x < 0 || x > NOTE_SEC) continue;
      const envelope = Math.min(1, x / 0.012) * Math.exp(-3.6 * x) * Math.min(1, (NOTE_SEC - x) / 0.2);
      v += envelope * (Math.sin(2 * Math.PI * n.hz * x) + 0.25 * Math.sin(4 * Math.PI * n.hz * x));
    }
    view.setInt16(44 + i * 2, Math.round(v * PEAK * 32767), true);
  }
  return buf;
}
