"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { eq } from "drizzle-orm";
import { requireAdmin } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { SCHEDULE_TAG } from "@/lib/station";
import { scriptHash } from "@/lib/script-hash";
import { hasPortuguese, prepareTranscript, transcriptVersion } from "@/lib/transcript";
import { replanAutoDays } from "@/lib/auto-days";
import { TRANSCRIPT_TAG } from "@/lib/transcripts";

export type TranscriptActionResult = { ok: true; message: string } | { ok: false; error: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = "/studio/transcripts";

/** Saves a lesson's script. Times are re-computed here from the lesson's real audio length (never trusted from the browser). */
export async function saveTranscript(assetId: string, text: string): Promise<TranscriptActionResult> {
  await requireAdmin();
  if (!UUID.test(assetId) || typeof text !== "string") return { ok: false, error: "Unknown lesson." };
  const db = getDb();
  const [asset] = await db
    .select({ kind: schema.assets.kind, durationSec: schema.assets.durationSec })
    .from(schema.assets)
    .where(eq(schema.assets.id, assetId))
    .limit(1);
  if (!asset || asset.kind !== "lesson") return { ok: false, error: "That lesson no longer exists." };

  const prepared = prepareTranscript(text, asset.durationSec);
  if (!prepared.ok) return prepared;
  const row = {
    lines: prepared.lines,
    source: text,
    sourceHash: scriptHash(text),
    origin: null,
    version: transcriptVersion(prepared.lines),
    hasPortuguese: hasPortuguese(prepared.lines),
    estimatedLines: prepared.estimated,
    doubts: [], // the times are the owner's own now
    updatedAt: new Date(),
  };
  await db
    .insert(schema.lessonTranscripts)
    .values({ assetId, ...row })
    .onConflictDoUpdate({ target: schema.lessonTranscripts.assetId, set: row });
  // New version in the day schedule → every player picks it up on its next sync (≤ 15 s).
  await replanAutoDays(); // the next week's readiness may have changed (§19)
  revalidatePath("/studio", "layout");
  revalidateTag(TRANSCRIPT_TAG);
  revalidateTag(SCHEDULE_TAG);
  revalidatePath(PAGE);
  const n = prepared.lines.length;
  return {
    ok: true,
    message: `Saved ${n} line${n === 1 ? "" : "s"}${prepared.estimated ? ` (${prepared.estimated} with estimated times)` : ""}. Listeners see it within 15 seconds.`,
  };
}

export async function deleteTranscript(assetId: string): Promise<TranscriptActionResult> {
  await requireAdmin();
  if (!UUID.test(assetId)) return { ok: false, error: "Unknown lesson." };
  await getDb().delete(schema.lessonTranscripts).where(eq(schema.lessonTranscripts.assetId, assetId));
  await replanAutoDays(); // the next week's readiness may have changed (§19)
  revalidatePath("/studio", "layout");
  revalidateTag(TRANSCRIPT_TAG);
  revalidateTag(SCHEDULE_TAG);
  revalidatePath(PAGE);
  return { ok: true, message: "Transcript removed. The player hides it for this lesson." };
}
