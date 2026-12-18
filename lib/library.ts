// Pure helpers for the studio library: validation, naming and metadata mapping. No I/O here.

export const UPLOAD_KINDS = ["music", "jingle", "ad", "news", "talk"] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

export const KIND_LABELS: Record<UploadKind | "bed", string> = {
  music: "Music",
  jingle: "Jingle",
  ad: "Ad bed",
  news: "News",
  talk: "Talk",
  bed: "Station bed",
};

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

export type AssetPatch = { title: string; artist: string | null; kind: UploadKind; weight: number };

export function parseAssetPatch(form: FormData): { ok: true; value: AssetPatch } | { ok: false; error: string } {
  const title = String(form.get("title") ?? "").trim();
  const artist = String(form.get("artist") ?? "").trim();
  const kind = form.get("kind");
  const weight = Number(form.get("weight"));
  if (!title) return { ok: false, error: "Title is required." };
  if (title.length > MAX_TEXT || artist.length > MAX_TEXT) return { ok: false, error: "Keep titles and artists under 200 characters." };
  if (!isUploadKind(kind)) return { ok: false, error: "Choose a valid kind." };
  if (!Number.isFinite(weight) || weight < 0 || weight > 2) return { ok: false, error: "Weight must be between 0 and 2." };
  return { ok: true, value: { title, artist: artist || null, kind, weight: Math.round(weight * 10) / 10 } };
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
