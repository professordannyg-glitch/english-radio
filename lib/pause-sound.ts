// Which pauses get the soft sound, and how loud it is at each moment (CLAUDE.md §28.6). Pure.
import type { Segment } from "./scheduler.ts";

/** The number changes with the sound: browsers keep the file for a year. */
export const PAUSE_SOUND = { id: "pause-sound", url: "/audio/pause-sound?v=1", durationSec: 32 } as const;
/** Shorter pauses are only a breath: silent. Longer ones aren't pauses but hours without a programme: also silent. */
const MIN_SEC = 8;
const MAX_SEC = 180;
const FADE_OUT_SEC = 2.5;

type Audio = Record<string, { url: string; durationSec: number }>;

/** The day with the soft sound in place of silence in its pauses. Times, order and every other item stay exactly as they are. */
export function withPauseSound<T extends { segments: Segment[]; audio: Audio }>(day: T): T {
  const has = (s: Segment) => s.kind === "bed" && s.durationSec >= MIN_SEC && s.durationSec <= MAX_SEC;
  if (!day.segments.some(has)) return day;
  return {
    ...day,
    segments: day.segments.map((s) => (has(s) ? { ...s, assetId: PAUSE_SOUND.id, loop: true } : s)),
    audio: { ...day.audio, [PAUSE_SOUND.id]: { url: PAUSE_SOUND.url, durationSec: PAUSE_SOUND.durationSec } },
  };
}

/** Volume of the player (0–1): the sound fades away before the next item starts; everything else is always at full volume. */
export function volumeAt(assetId: string, remainingSec: number): number {
  if (assetId !== PAUSE_SOUND.id) return 1;
  return Math.max(0, Math.min(1, remainingSec / FADE_OUT_SEC));
}
