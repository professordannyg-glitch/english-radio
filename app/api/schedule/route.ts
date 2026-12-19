import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/env";
import { dayClock } from "@/lib/scheduler";
import { getPlayerSchedule } from "@/lib/station";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A whole day for the player. With ?v= (a version from /api/now) the response is immutable, so the CDN serves it. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const day = Number(url.searchParams.get("day"));
  const today = dayClock(Date.now(), serverEnv.station().epochUTCms).dayIndex;
  if (!Number.isInteger(day) || Math.abs(day - today) > 1) {
    return NextResponse.json({ error: "Only yesterday, today and tomorrow are available." }, { status: 400 });
  }
  const schedule = await getPlayerSchedule(day);
  const versioned = url.searchParams.has("v") && schedule?.version === url.searchParams.get("v");
  return NextResponse.json(schedule, {
    headers: {
      "Cache-Control": versioned
        ? "public, max-age=3600, s-maxage=86400, immutable"
        : "no-store", // unversioned = "whatever airs now": never let a CDN hold an old day
    },
  });
}
