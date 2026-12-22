// The voice of the live time announcement (§20). Pure rules, tested; the player calls the browser's own free speech.

/** The voice starts here, after the chime has faded. */
export const TIME_VOICE_AT_SEC = 2.6;
/** Joining later than this into the announcement: no voice (the sentence would run into the lesson); the times stay on screen. */
export const TIME_VOICE_LATEST_SEC = 3.6;
/** A little slower than normal speech, for learners. Measured in Edge: 8 to 11 s with start-up, so it ends inside TIME_CHECK_SEC. */
export const TIME_VOICE_RATE = 0.95;

export function shouldSpeakTime(input: { kind: string; offsetSec: number; playing: boolean; alreadySpoken: boolean }): boolean {
  const { kind, offsetSec, playing, alreadySpoken } = input;
  return kind === "time" && playing && !alreadySpoken && offsetSec >= TIME_VOICE_AT_SEC && offsetSec <= TIME_VOICE_LATEST_SEC;
}

interface VoiceLike {
  name: string;
  lang: string;
}

/** Clearest voices first; names as browsers list them. */
const PREFERRED = [/natural/i, /google us english/i, /samantha/i, /ava|allison/i, /aria|jenny|guy/i, /zira|david/i];

/** An English voice, US first. "default" = the browser lists none yet (it picks one from the language); null = no English voice: stay silent. */
export function pickEnglishVoice<T extends VoiceLike>(voices: readonly T[]): T | "default" | null {
  if (voices.length === 0) return "default";
  const lang = (v: T) => v.lang.replace("_", "-").toLowerCase();
  const english = voices.filter((v) => lang(v).startsWith("en"));
  const us = english.filter((v) => lang(v) === "en-us");
  const pool = us.length ? us : english;
  for (const want of PREFERRED) {
    const found = pool.find((v) => want.test(v.name));
    if (found) return found;
  }
  return pool[0] ?? null;
}
