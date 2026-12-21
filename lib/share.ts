// Social sharing links (CLAUDE.md §18). Pure: plain share URLs, no SDKs, no tracking scripts, nothing paid.
import { LEVEL_LABELS, cefrLabel, type Level } from "@/lib/scheduler";

export const SHARE_STATION_NAME = "Professor Denny English Radio";

export interface ShareInput {
  /** The station page, e.g. https://english-radio.vercel.app/ */
  url: string;
  /** The lesson on air; null between lessons (station IDs, phrases, beds). */
  lessonTitle: string | null;
  level: Level | null;
}

/** "Beginner (A1)" */
export function levelLabel(level: Level): string {
  return `${LEVEL_LABELS[level]} (${cefrLabel(level)})`;
}

export function shareText({ lessonTitle, level }: Omit<ShareInput, "url">): string {
  if (lessonTitle) {
    return `I'm listening to "${lessonTitle}"${level ? ` · ${levelLabel(level)}` : ""} on ${SHARE_STATION_NAME}, free English radio 24/7 for learners.`;
  }
  return `${SHARE_STATION_NAME}: free English radio 24/7 for learners, beginner to advanced.`;
}

export interface ShareLinks {
  whatsapp: string;
  facebook: string;
  x: string;
  /** What "Copy link" puts on the clipboard. */
  copy: string;
}

export function shareLinks(input: ShareInput): ShareLinks {
  const text = shareText(input);
  const e = encodeURIComponent;
  return {
    whatsapp: `https://wa.me/?text=${e(`${text} ${input.url}`)}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${e(input.url)}`,
    x: `https://x.com/intent/tweet?text=${e(text)}&url=${e(input.url)}`,
    copy: `${text} ${input.url}`,
  };
}
