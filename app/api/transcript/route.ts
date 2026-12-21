import { NextResponse } from "next/server";
import { getTranscript } from "@/lib/transcripts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A lesson's timed transcript. With ?v= matching the stored version the response is immutable, so the CDN serves it. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id") ?? "";
  if (!UUID.test(id)) return NextResponse.json(null, { status: 400 });
  const transcript = await getTranscript(id);
  if (!transcript) return NextResponse.json(null, { status: 404, headers: { "Cache-Control": "public, max-age=60, s-maxage=300" } });
  const versioned = url.searchParams.get("v") === transcript.version;
  return NextResponse.json(transcript, {
    headers: { "Cache-Control": versioned ? "public, max-age=86400, s-maxage=604800, immutable" : "no-store" },
  });
}
