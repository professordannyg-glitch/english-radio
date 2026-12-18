import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Station state as listeners re-sync to it. The shape is final; the values come from the scheduler in P3/P6. */
export type NowResponse = {
  serverNowUTCms: number;
  status: "on_air" | "unprogrammed";
  dayIndex: number | null;
  secondsOfDay: number | null;
  current: null | { segmentId: string; kind: string; title: string; startSec: number; endSec: number; seekOffsetSec: number; audioUrl: string };
  next: null | { segmentId: string; kind: string; title: string; startSec: number };
};

export function GET() {
  // No programmed day exists until the database (P2) and scheduler (P3) land, so the honest answer is "unprogrammed".
  const body: NowResponse = {
    serverNowUTCms: Date.now(),
    status: "unprogrammed",
    dayIndex: null,
    secondsOfDay: null,
    current: null,
    next: null,
  };
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
