// Server side of the live transcript (CLAUDE.md §18). Listener reads go through the data cache and the CDN, never
// straight to the database (§4). Any failure (e.g. the table not migrated yet) returns "no transcript": playback never depends on it.
import { unstable_cache } from "next/cache";
import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { keepCopy, lastCopy } from "@/lib/last-good";
import type { TranscriptLine } from "@/lib/transcript";

export const TRANSCRIPT_TAG = "transcripts";

export interface PublicTranscript {
  assetId: string;
  version: string;
  lines: TranscriptLine[];
  /** How many lines have estimated times; 0 = every line starts at a time measured from the audio or typed in. */
  estimatedLines: number;
}

/** Transcript versions for the given assets (called inside the cached day build). {} on any error. */
export async function transcriptVersions(assetIds: readonly string[]): Promise<Record<string, string>> {
  if (assetIds.length === 0) return {};
  try {
    const rows = await getDb()
      .select({ assetId: schema.lessonTranscripts.assetId, version: schema.lessonTranscripts.version })
      .from(schema.lessonTranscripts)
      .where(inArray(schema.lessonTranscripts.assetId, [...assetIds]));
    return Object.fromEntries(rows.map((r) => [r.assetId, r.version]));
  } catch (error) {
    console.error("[transcripts] versions unavailable:", error instanceof Error ? error.message : error);
    return {};
  }
}

/** Straight from the database: for the Studio only (listeners use getTranscript). */
export async function loadTranscript(assetId: string): Promise<PublicTranscript | null> {
  const [row] = await getDb()
    .select({
      assetId: schema.lessonTranscripts.assetId,
      version: schema.lessonTranscripts.version,
      lines: schema.lessonTranscripts.lines,
      estimatedLines: schema.lessonTranscripts.estimatedLines,
    })
    .from(schema.lessonTranscripts)
    .where(eq(schema.lessonTranscripts.assetId, assetId))
    .limit(1);
  return row ?? null;
}

const cachedTranscript = unstable_cache(loadTranscript, ["lesson-transcript-v2", serverEnv.deploymentId()], {
  tags: [TRANSCRIPT_TAG],
  revalidate: 6 * 3600,
});

/** A lesson's transcript for listeners: from the cache, else the last good copy (§26); null when there is none. */
export async function getTranscript(assetId: string, databaseDown = false): Promise<PublicTranscript | null> {
  if (databaseDown) return lastCopy<PublicTranscript>(`transcript-${assetId}`);
  try {
    const t = await cachedTranscript(assetId);
    if (t) await keepCopy(`transcript-${assetId}`, t.version, t);
    return t;
  } catch (error) {
    console.error("[transcripts] could not load:", error instanceof Error ? error.message : error);
    return lastCopy<PublicTranscript>(`transcript-${assetId}`);
  }
}
