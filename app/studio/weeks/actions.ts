"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { requireAdmin } from "@/lib/auth";
import { ensureAutoDay, replanAutoDays } from "@/lib/auto-days";
import { getDb, schema } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { parseWeek } from "@/lib/library";
import { DAY_SEC, dayClock } from "@/lib/scheduler";
import { SCHEDULE_TAG } from "@/lib/station";
import { importTranscripts, readImportFiles } from "@/lib/transcript-store";
import { TRANSCRIPT_TAG } from "@/lib/transcripts";
import { ensureWeekChanges, loadReadiness, storeManualWeek } from "@/lib/week-state";
import { manualSwitch, weekAt } from "@/lib/weeks";

export type WeekActionResult = { ok: true; message: string } | { ok: false; error: string; needsConfirm?: boolean };

function refresh() {
  revalidatePath("/studio", "layout");
  revalidateTag(TRANSCRIPT_TAG);
  revalidateTag(SCHEDULE_TAG);
}

/** Starts a week by hand at the next full hour. The Monday rotation then continues from it. */
export async function startWeek(input: { week: number; confirmed: boolean }): Promise<WeekActionResult> {
  await requireAdmin();
  const week = parseWeek(input.week);
  if (!week) return { ok: false, error: "Choose a week from 1 to 4." };
  const check = manualSwitch((await loadReadiness())[week], input.confirmed === true);
  if (!check.ok) return check;

  const clock = dayClock(Date.now(), serverEnv.station().epochUTCms);
  const nextHour = (Math.floor(clock.secondsOfDay / 3600) + 1) * 3600;
  const [dayIndex, fromSec] = nextHour >= DAY_SEC ? [clock.dayIndex + 1, 0] : [clock.dayIndex, nextHour];
  // The week in force stays recorded, and today is stored, before the change is written.
  const changes = await ensureWeekChanges(clock.dayIndex);
  await ensureAutoDay(clock.dayIndex);
  if (weekAt(changes, dayIndex, fromSec) === week && weekAt(changes, clock.dayIndex, clock.secondsOfDay) === week) {
    return { ok: true, message: `Week ${week} is already on air.` };
  }
  await storeManualWeek(week, dayIndex, fromSec);
  await replanAutoDays();
  refresh();
  return { ok: true, message: `Week ${week} starts at the next full hour. Next Monday the rotation continues from it.` };
}

/** Saves the prepared scripts of one week for lessons that don't have a transcript yet. */
export async function importWeek(weekInput: number): Promise<WeekActionResult> {
  await requireAdmin();
  const week = parseWeek(weekInput);
  if (!week) return { ok: false, error: "Choose a week from 1 to 4." };
  let files;
  try {
    files = readImportFiles({ week });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "The script files couldn't be read." };
  }
  if (files.length === 0) return { ok: false, error: `No scripts are prepared for Week ${week} yet.` };
  const problems: string[] = [];
  const s = await importTranscripts(getDb(), files, { log: (line) => (/^\s*[?✗!]/.test(line) ? problems.push(line.trim()) : undefined) });
  await replanAutoDays();
  refresh();
  const summary = `Week ${week}: ${s.saved} imported, ${s.kept} already there, ${s.proven} proven in sync now`;
  const missing = s.unmatched + s.ambiguous + s.failed;
  if (missing === 0) return { ok: true, message: `${summary}.` };
  return { ok: false, error: `${summary}, ${missing} not imported (nothing was guessed): ${problems.slice(0, 5).join(" ")}${missing > 5 ? ` and ${missing - 5} more` : ""}` };
}

/**
 * The owner checked the sync by ear in the preview. Only needed for transcripts the advance check could not prove
 * (e.g. corrected in the Studio): prepared weeks are proven automatically when their audio is uploaded.
 */
export async function confirmSync(assetId: string): Promise<WeekActionResult> {
  await requireAdmin();
  if (!/^[0-9a-f-]{36}$/i.test(assetId)) return { ok: false, error: "Unknown lesson." };
  const { lessonTranscripts: t } = schema;
  const rows = await getDb()
    .update(t)
    .set({ syncProvenVersion: sql`${t.version}`, syncProof: "owner" })
    .where(and(eq(t.assetId, assetId), eq(t.estimatedLines, 0)))
    .returning({ id: t.assetId });
  if (rows.length === 0) return { ok: false, error: "This transcript has estimated times, so its sync can't be exact yet." };
  await replanAutoDays();
  refresh();
  return { ok: true, message: "Sync confirmed for this lesson." };
}
