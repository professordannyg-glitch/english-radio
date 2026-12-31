// One MP3 per live time announcement (§20): chime, "… it is 4:30 PM Brasília Time,", "or 2:30 PM Eastern …", silence to the end.
// Every clip is 24 kHz mono CBR 48 kbps without a bit reservoir, so its frames can be joined as they are, with no re-encoding.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { TIME_CHECK_SEC } from "@/lib/scheduler";
import { parseTimeVoice } from "@/lib/time-voice";

export const FRAME_BYTES = 144;
export const FRAME_SEC = 0.024;
const CHIME_FRAMES = 108; // 2.592 s = TIME_VOICE_AT_SEC
const GAP_FRAMES = 6; // a breath between the two times
const TOTAL_FRAMES = Math.round(TIME_CHECK_SEC / FRAME_SEC);

function clip(name: string): Buffer | null {
  const path = join(process.cwd(), "data/time-voice", `${name}.mp3`);
  return existsSync(path) ? readFileSync(path) : null;
}

/** null = not a real announcement, or no clip for that minute: the player then plays the chime and shows the times. Never another time. */
export function timeCheckMp3(name: string): Uint8Array<ArrayBuffer> | null {
  const times = parseTimeVoice(name);
  const chime = clip("chime");
  const silence = clip("silence");
  const brasilia = times && clip(`b-${times.brasilia}`);
  const eastern = times && clip(`e-${times.eastern}`);
  if (!chime || !silence || !brasilia || !eastern) return null;
  const out = new Uint8Array(TOTAL_FRAMES * FRAME_BYTES);
  for (let i = 0; i < TOTAL_FRAMES; i++) out.set(silence, i * FRAME_BYTES);
  let at = CHIME_FRAMES * FRAME_BYTES;
  out.set(chime.subarray(0, at), 0);
  out.set(brasilia, at);
  at += brasilia.length + GAP_FRAMES * FRAME_BYTES;
  if (at + eastern.length > out.length) return null; // it would be cut: tested, never happens
  out.set(eastern, at);
  return out;
}
