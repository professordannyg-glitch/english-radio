// Pure helpers for the studio library: validation, naming and metadata mapping. No I/O here.
import { ALL_DAYS, LEVELS, WEEKDAYS, dayFits, type Level, type SegmentKind, type Weekday } from "./scheduler";

export const UPLOAD_KINDS = ["lesson", "station_id", "phrase", "music_bed"] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

export const KIND_LABELS: Record<UploadKind | "promo" | "bed", string> = {
  lesson: "Lesson",
  station_id: "Station ID",
  phrase: "Phrase of the Hour",
  promo: "Old promo (not aired)",
  music_bed: "Music bed",
  bed: "Station bed",
};

/** Kinds that carry a learning level: lessons only. Station IDs, Phrases of the Hour and music beds air in every hour. */
export const LEVELLED_KINDS: readonly UploadKind[] = ["lesson"];

export function parseLevel(value: unknown): Level | null | undefined {
  if (value === null || value === undefined || value === "") return null;
  return typeof value === "string" && (LEVELS as readonly string[]).includes(value) ? (value as Level) : undefined;
}

/** Weekdays a lesson airs (§16): a mask 1–127 (Monday = 1 … Sunday = 64, 127 = all seven). Lessons must pick at
 * least one day (no "Every day" default since 20 Dec 2026): missing, 0, out of range or not a whole number is refused. */
export function parseDays(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= ALL_DAYS ? n : undefined;
}

/** Bandwidth rule (CLAUDE.md §8): speech mono ≤ 48 kbps, beds ≤ 64 kbps. Returns a friendly warning or null. */
export function audioSizeWarning(probe: { channels?: number; bitrate?: number }): string | null {
  const tips: string[] = [];
  if (probe.channels !== undefined && probe.channels > 1) tips.push("it is stereo (mono halves the size)");
  if (probe.bitrate !== undefined && probe.bitrate > 64_000) tips.push(`it is ${Math.round(probe.bitrate / 1000)} kbps (48 kbps is enough for speech)`);
  return tips.length ? `Heavy file: ${tips.join(" and ")}. Smaller files keep the station inside the free bandwidth.` : null;
}

export const AUDIO_MIME_TYPES = [
  "audio/mpeg",
  "audio/mp3",
  "audio/mp4",
  "audio/x-m4a",
  "audio/aac",
  "audio/ogg",
  "audio/opus",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/flac",
  "audio/x-flac",
  "audio/webm",
];

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
/** Uploaded audio never changes (unique names), so browsers may cache it for a year. */
export const AUDIO_CACHE_MAX_AGE_SEC = 365 * 24 * 3600;
export const MAX_TEXT = 200;

export function isUploadKind(value: unknown): value is UploadKind {
  return typeof value === "string" && (UPLOAD_KINDS as readonly string[]).includes(value);
}

export function isAudioMimeType(value: string): boolean {
  return AUDIO_MIME_TYPES.includes(value.toLowerCase().split(";")[0]!.trim());
}

/** "audio/music/my-song.mp3". Blob adds a random suffix, so names never collide. */
export function blobPathnameFor(kind: UploadKind, fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  const base = (dot > 0 ? fileName.slice(0, dot) : fileName)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `audio/${kind}/${base || "audio"}${ext ? `.${ext}` : ""}`;
}

export function titleFromFileName(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  return base.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT) || "Untitled";
}

export interface ProbeResult {
  durationSec?: number;
  title?: string;
  artist?: string;
  channels?: number;
  /** bits per second */
  bitrate?: number;
}

export type AssetFields = { title: string; artist: string | null; durationSec: number };

/** Maps a metadata probe to asset fields. A file without a readable duration is rejected. */
export function assetFieldsFromProbe(probe: ProbeResult, fileName: string): AssetFields | { error: string } {
  const durationSec = probe.durationSec;
  if (durationSec === undefined || !Number.isFinite(durationSec) || durationSec <= 0) {
    return { error: `Couldn't read the length of "${fileName}". Try exporting it again as MP3 or WAV.` };
  }
  const title = probe.title?.trim().slice(0, MAX_TEXT) || titleFromFileName(fileName);
  const artist = probe.artist?.trim().slice(0, MAX_TEXT) || null;
  return { title, artist, durationSec: Math.round(durationSec * 1000) / 1000 };
}

export type AssetPatch = { title: string; artist: string | null; kind: UploadKind; level: Level | null; days: number; weight: number };

export function parseAssetPatch(form: FormData): { ok: true; value: AssetPatch } | { ok: false; error: string } {
  const title = String(form.get("title") ?? "").trim();
  const artist = String(form.get("artist") ?? "").trim();
  const kind = form.get("kind");
  const weight = Number(form.get("weight"));
  if (!title) return { ok: false, error: "Title is required." };
  if (title.length > MAX_TEXT || artist.length > MAX_TEXT) return { ok: false, error: "Keep titles and artists under 200 characters." };
  if (!isUploadKind(kind)) return { ok: false, error: "Choose a valid kind." };
  if (!Number.isFinite(weight) || weight < 0 || weight > 2) return { ok: false, error: "Weight must be between 0 and 2." };
  const level = parseLevel(form.get("level"));
  if (level === undefined) return { ok: false, error: "Choose a valid level." };
  if (LEVELLED_KINDS.includes(kind) && level === null) {
    return { ok: false, error: "Lessons need a level: they air only in hours of that level." };
  }
  // Only lessons have days; other kinds play every day and ignore the field.
  const days = LEVELLED_KINDS.includes(kind) ? parseDays(form.get("days")) : ALL_DAYS;
  if (days === undefined) return { ok: false, error: "Pick at least one day for this lesson." };
  return {
    ok: true,
    value: { title, artist: artist || null, kind, level: LEVELLED_KINDS.includes(kind) ? level : null,
      days: LEVELLED_KINDS.includes(kind) ? days : ALL_DAYS,
      weight: Math.round(weight * 10) / 10 },
  };
}

/** The Library's day view (§16): `?day=mon…sun` or `all`; missing or unknown = null (the page shows today). */
export function parseDayFilter(params: Record<string, string | string[] | undefined>): Weekday | "all" | null {
  const raw = params.day;
  const d = (Array.isArray(raw) ? raw[0] : raw) ?? "";
  return d === "all" || (WEEKDAYS as readonly string[]).includes(d) ? (d as Weekday | "all") : null;
}

/** What airs on `day`: lessons booked for it, grouped Beginner → Advanced then by title,
 * followed by everything level-free (station IDs, phrases, music beds, the station bed play every day).
 * "all" keeps every item in its original order. */
export function itemsForDay<T extends { kind: SegmentKind; level: Level | null; days: number; title: string }>(
  items: readonly T[],
  day: Weekday | "all",
): T[] {
  if (day === "all") return [...items];
  const rank = (l: Level | null) => (l === null ? LEVELS.length : LEVELS.indexOf(l));
  const lessons = items
    .filter((a) => a.kind === "lesson" && dayFits(a, day))
    .sort((a, b) => rank(a.level) - rank(b.level) || a.title.localeCompare(b.title));
  return [...lessons, ...items.filter((a) => a.kind !== "lesson")];
}

export function parseLibraryQuery(params: Record<string, string | string[] | undefined>): {
  q: string;
  kind: UploadKind | "bed" | null;
} {
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const q = first(params.q).trim().slice(0, 100);
  const k = first(params.kind);
  return { q, kind: isUploadKind(k) || k === "bed" ? k : null };
}
