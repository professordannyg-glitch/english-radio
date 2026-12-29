// Lessons whose recording says the teacher's name alone before every turn ("Denny." … "Anna."), and the moments to silence
// (CLAUDE.md §29). Plain Node loads this too: relative .ts imports only.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { muteMp3 } from "./mp3-mute.ts";

export interface SpokenNames {
  /** The MP3's file name. */
  audio: string;
  /** SHA-256 of the owner's file and of the same file with the names silenced. */
  sha256: string;
  cleanSha256: string;
  /** [from, to] in seconds. */
  names: [number, number][];
}

const DIR = "data/spoken-names";
/** Clean copies live here in storage; the owner's own files stay where they are. */
export const CLEAN_PREFIX = "audio/lesson/names-removed/";

export const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

export function readSpokenNames(): SpokenNames[] {
  return readdirSync(join(process.cwd(), DIR))
    .filter((n) => n.endsWith(".json"))
    .sort()
    .flatMap((n) => (JSON.parse(readFileSync(join(process.cwd(), DIR, n), "utf8")) as { lessons: SpokenNames[] }).lessons);
}

export const cleanPathname = (l: SpokenNames): string => `${CLEAN_PREFIX}${l.audio.replace(/\.mp3$/i, "")}-${l.cleanSha256.slice(0, 12)}.mp3`;

/** The file without the spoken names, or null when this isn't exactly the measured recording (then it is left alone). */
export function withoutSpokenNames(original: Uint8Array, l: SpokenNames): Uint8Array | null {
  if (sha256(original) !== l.sha256) return null;
  const { bytes } = muteMp3(original, l.names);
  return bytes.length === original.length && sha256(bytes) === l.cleanSha256 ? bytes : null;
}
