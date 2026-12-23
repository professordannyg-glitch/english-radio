import { NextResponse } from "next/server";
import type { TranscriptChunkResponse } from "@/app/api/transcript/route";
import { auth } from "@/lib/auth";
import { hasPortuguese, transcriptChunk } from "@/lib/transcript";
import { loadTranscript } from "@/lib/transcripts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRIVATE = { headers: { "Cache-Control": "private, no-store" } } as const;

/** The same chunks as /api/transcript, for a lesson that is not on air: the Studio's sync preview (§19). Admin only. */
export async function GET(request: Request) {
  if (!(await auth())?.user) return NextResponse.json(null, { status: 401, ...PRIVATE });
  const url = new URL(request.url);
  const id = url.searchParams.get("id") ?? "";
  const chunk = Number(url.searchParams.get("chunk"));
  if (!UUID.test(id) || !Number.isInteger(chunk) || chunk < 0) return NextResponse.json(null, { status: 400, ...PRIVATE });
  const transcript = await loadTranscript(id);
  if (!transcript || url.searchParams.get("v") !== transcript.version) return NextResponse.json(null, { status: 404, ...PRIVATE });
  const body: TranscriptChunkResponse = {
    assetId: id,
    version: transcript.version,
    chunk,
    hasPortuguese: hasPortuguese(transcript.lines),
    exact: transcript.estimatedLines === 0,
    lines: transcriptChunk(transcript.lines, chunk),
  };
  return NextResponse.json(body, PRIVATE);
}
