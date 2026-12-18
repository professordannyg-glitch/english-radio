// Server-side Blob helpers (Node runtime only).
import { del, head } from "@vercel/blob";
import { parseWebStream } from "music-metadata";
import { serverEnv } from "@/lib/env";
import type { ProbeResult } from "@/lib/library";

export interface StoredBlob {
  url: string;
  pathname: string;
  contentType: string;
  size: number;
}

/** Confirms the URL is a blob in our own store (throws otherwise) and returns its details. */
export async function getOwnBlob(url: string): Promise<StoredBlob> {
  const meta = await head(url, { token: serverEnv.blobToken() });
  return { url: meta.url, pathname: meta.pathname, contentType: meta.contentType, size: meta.size };
}

/** Streams the file once and reads its real duration and tags. */
export async function probeAudio(blob: StoredBlob): Promise<ProbeResult> {
  const res = await fetch(blob.url, { cache: "no-store" });
  if (!res.ok || !res.body) throw new Error(`Couldn't download the upload (HTTP ${res.status})`);
  const meta = await parseWebStream(
    res.body,
    { mimeType: blob.contentType, size: blob.size },
    { duration: true, skipCovers: true },
  );
  return {
    durationSec: meta.format.duration,
    title: meta.common.title,
    artist: meta.common.artist ?? meta.common.albumArtist,
    channels: meta.format.numberOfChannels,
    bitrate: meta.format.bitrate,
  };
}

export async function deleteBlob(url: string): Promise<void> {
  await del(url, { token: serverEnv.blobToken() });
}
