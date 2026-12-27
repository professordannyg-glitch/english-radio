import { NextResponse } from "next/server";
import { backupTranscript } from "@/lib/backup-day";
import { serverEnv } from "@/lib/env";
import { dayClock } from "@/lib/scheduler";
import { withCurrentPrice } from "@/lib/script-requests";
import { databaseDown, getDaySchedule } from "@/lib/station";
import { chunkAllowed, hasPortuguese, liveOffsetForAsset, transcriptChunk } from "@/lib/transcript";
import { getTranscript } from "@/lib/transcripts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DENIED = { headers: { "Cache-Control": "no-store" } } as const;

/** What a listener receives: only the lines around the live moment of a lesson that is on air now. */
export interface TranscriptChunkResponse {
  assetId: string;
  version: string;
  chunk: number;
  /** Whether the whole transcript has Portuguese (so the language toggle doesn't flicker between chunks). */
  hasPortuguese: boolean;
  /** Every line's start is exact (measured from the audio or typed in): light each line at its start, no voice guessing. */
  exact: boolean;
  lines: { startSec: number; endSec: number; speaker: string | null; en: string; pt: string | null }[];
}

/**
 * The live transcript, one chunk at a time (?id=&v=&chunk=). Complete scripts are sold (§15), so this never returns a
 * whole transcript: a chunk is served only while its lesson is on air and only near the live position. Reads the
 * cached day and the cached transcript (never the database per request, §4); a short CDN cache lets listeners share chunks.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id") ?? "";
  const chunk = Number(url.searchParams.get("chunk"));
  if (!UUID.test(id) || !Number.isInteger(chunk) || chunk < 0) return NextResponse.json(null, { status: 400, ...DENIED });

  const { epochUTCms } = serverEnv.station();
  const clock = dayClock(Date.now(), epochUTCms);
  const day = await getDaySchedule(clock.dayIndex);
  const liveOffset = day ? liveOffsetForAsset(day.segments, id, clock.secondsOfDay) : null;
  if (!chunkAllowed(liveOffset, chunk)) return NextResponse.json(null, { status: 403, ...DENIED });

  // While the database refuses requests the same script comes from the backup copy (§25).
  const asked = url.searchParams.get("v");
  const stored = await getTranscript(id, databaseDown());
  const transcript = stored?.version === asked ? stored : backupTranscript(id);
  if (!transcript || asked !== transcript.version) return NextResponse.json(null, { status: 404, ...DENIED });

  const body: TranscriptChunkResponse = {
    assetId: id,
    version: transcript.version,
    chunk,
    hasPortuguese: hasPortuguese(transcript.lines),
    exact: transcript.estimatedLines === 0,
    lines: withCurrentPrice(transcriptChunk(transcript.lines, chunk)),
  };
  return NextResponse.json(body, { headers: { "Cache-Control": "public, max-age=0, s-maxage=30" } });
}
