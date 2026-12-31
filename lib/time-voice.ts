// The voice of the live time announcement (§20). Pure rules, tested. The clips are read by lib/audio/time-check-mp3.ts.
import { BRASILIA_TZ, EASTERN_TZ } from "@/lib/scheduler";

/** The voice starts here, after the chime has faded. */
export const TIME_VOICE_AT_SEC = 2.592;
/** Raise it when the clips or the chime change: the files are cached for a year. */
export const TIME_VOICE_VERSION = 1;

export type TimeVoice = "female" | "male";

/** Every other announcement: the female voice has the first half of the hour (:00), the male voice the second (:30, or later after a long lesson). */
export function timeVoiceOf(minute: number): TimeVoice {
  return minute < 30 ? "female" : "male";
}

/** "1630" for 4:30 PM in a zone. */
function hhmm(utcMs: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(utcMs);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return get("hour") + get("minute");
}

/** The announcement's audio for one instant, from the same clock as its sentence (timeCheckAt), so voice and text always agree. */
export function timeVoiceUrl(utcMs: number): string {
  return `/audio/time-check/v${TIME_VOICE_VERSION}-${hhmm(utcMs, BRASILIA_TZ)}-${hhmm(utcMs, EASTERN_TZ)}`;
}

/** The two clips a file name asks for; null unless it is this version and a real pair (Eastern is one or two hours behind Brasília). */
export function parseTimeVoice(name: string): { brasilia: string; eastern: string } | null {
  const m = /^v(\d+)-([01]\d|2[0-3])([0-5]\d)-([01]\d|2[0-3])([0-5]\d)$/.exec(name);
  if (!m || Number(m[1]) !== TIME_VOICE_VERSION || m[3] !== m[5]) return null;
  const behind = (Number(m[2]) - Number(m[4]) + 24) % 24;
  return behind === 1 || behind === 2 ? { brasilia: `${m[2]}${m[3]}`, eastern: `${m[4]}${m[5]}` } : null;
}
