import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/env";
import { dayClock } from "@/lib/scheduler";
import { getDaySchedule } from "@/lib/station";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Time sync for listeners. Reads only the cached schedule (never the database per request). */
export type NowResponse = {
  serverNowUTCms: number;
  dayIndex: number;
  secondsOfDay: number;
  /** Changes when the admin saves the timeline; the client then refetches /api/schedule. */
  version: string | null;
};

export async function GET() {
  const { epochUTCms } = serverEnv.station();
  const serverNowUTCms = Date.now();
  const clock = dayClock(serverNowUTCms, epochUTCms);
  const schedule = await getDaySchedule(clock.dayIndex);
  const body: NowResponse = { serverNowUTCms, ...clock, version: schedule?.version ?? null };
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
