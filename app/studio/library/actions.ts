"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { SCHEDULE_TAG } from "@/lib/station";
import { and, eq, ne, sql } from "drizzle-orm";
import { requireAdmin } from "@/lib/auth";
import { deleteBlob, getOwnBlob, probeAudio } from "@/lib/blob";
import { getDb, schema } from "@/lib/db";
import { replanAutoDays } from "@/lib/auto-days";
import { purgeLevelMismatches } from "@/lib/level-guard";
import {
  LEVELLED_KINDS,
  assetFieldsFromProbe,
  audioSizeWarning,
  isAudioMimeType,
  isUploadKind,
  parseAssetPatch,
  parseDays,
  parseLevel,
} from "@/lib/library";
import { ALL_DAYS, WEEKDAYS, WEEKDAY_LABELS, dayBit, type Weekday } from "@/lib/scheduler";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIBRARY = "/studio/library";
const TIMELINE = "/studio/timeline";

/** Called by the upload panel after the browser finished uploading to Blob. */
export async function registerUpload(input: { url: string; kind: string; level?: string; days?: number; fileName: string }): Promise<ActionResult> {
  await requireAdmin();
  if (!isUploadKind(input.kind)) return { ok: false, error: "Choose a valid kind." };
  const level = parseLevel(input.level);
  if (level === undefined) return { ok: false, error: "Choose a valid level." };
  if (LEVELLED_KINDS.includes(input.kind) && level === null) {
    return { ok: false, error: "Lessons need a level: they air only in hours of that level." };
  }
  const days = LEVELLED_KINDS.includes(input.kind) ? parseDays(input.days) : ALL_DAYS;
  if (days === undefined) return { ok: false, error: "Pick at least one day for this lesson." };

  let blob;
  try {
    blob = await getOwnBlob(input.url);
  } catch {
    return { ok: false, error: "That upload isn't in this station's storage." };
  }
  if (!blob.pathname.startsWith(`audio/${input.kind}/`) || !isAudioMimeType(blob.contentType)) {
    await deleteBlob(blob.url);
    return { ok: false, error: "That file isn't a supported audio upload." };
  }

  let fields;
  let warning: string | null = null;
  try {
    const probe = await probeAudio(blob);
    warning = audioSizeWarning(probe);
    fields = assetFieldsFromProbe(probe, input.fileName);
  } catch {
    fields = { error: `Couldn't read "${input.fileName}". It may be damaged or not really audio.` };
  }
  if ("error" in fields) {
    await deleteBlob(blob.url);
    return { ok: false, error: fields.error };
  }

  await getDb()
    .insert(schema.assets)
    .values({
      kind: input.kind,
      level: LEVELLED_KINDS.includes(input.kind) ? level : null,
      days: LEVELLED_KINDS.includes(input.kind) ? days : ALL_DAYS,
      title: fields.title,
      artist: fields.artist,
      durationSec: fields.durationSec,
      blobUrl: blob.url,
      blobPathname: blob.pathname,
      mimeType: blob.contentType,
      sizeBytes: blob.size,
    })
    .onConflictDoNothing({ target: schema.assets.blobPathname });
  await replanAutoDays(); // the new item joins its level's (and weekdays') rotation the current rotation cycle and airs soon
  revalidatePath(LIBRARY);
  revalidatePath(TIMELINE);
  revalidateTag(SCHEDULE_TAG);
  return { ok: true, message: warning ? `${fields.title}. ${warning}` : fields.title };
}

export async function updateAsset(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requireAdmin();
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id)) return { ok: false, error: "Unknown item." };
  const parsed = parseAssetPatch(form);
  if (!parsed.ok) return parsed;

  const db = getDb();
  const [existing] = await db
    .select({ isStationBed: schema.assets.isStationBed })
    .from(schema.assets)
    .where(eq(schema.assets.id, id))
    .limit(1);
  if (!existing) return { ok: false, error: "That item no longer exists." };
  // The station bed keeps its kind; only its title can change.
  const patch = existing.isStationBed ? { title: parsed.value.title } : parsed.value;
  await db.update(schema.assets).set(patch).where(eq(schema.assets.id, id));
  // Strict level matching: saved slots this edit made wrong are removed at once (they air the bed).
  const removed = await purgeLevelMismatches();
  await replanAutoDays();
  revalidatePath(LIBRARY);
  revalidatePath(TIMELINE);
  revalidateTag(SCHEDULE_TAG);
  return {
    ok: true,
    message: removed
      ? `Saved. Removed ${removed} scheduled slot${removed === 1 ? "" : "s"} that no longer match their hour's level; run Auto-program to refill.`
      : "Saved",
  };
}

const isWeekday = (v: unknown): v is Weekday => typeof v === "string" && (WEEKDAYS as readonly string[]).includes(v);

/** Day view (§16): takes ONE lesson off ONE weekday. Its other days stay; the audio file is kept. A lesson taken off
 * its last day has no day (never airs) until a day is picked again in its editor. */
export async function removeFromDay(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requireAdmin();
  const id = String(form.get("id") ?? "");
  const day = form.get("day");
  if (!UUID.test(id) || !isWeekday(day)) return { ok: false, error: "Unknown item or day." };
  const keep = ALL_DAYS & ~dayBit(day);
  await getDb()
    .update(schema.assets)
    .set({ days: sql`${schema.assets.days} & ${keep}` })
    .where(and(eq(schema.assets.id, id), eq(schema.assets.kind, "lesson")));
  await replanAutoDays(); // later hours re-plan without it on that day
  revalidatePath(LIBRARY);
  revalidatePath(TIMELINE);
  revalidateTag(SCHEDULE_TAG);
  return { ok: true, message: `Removed from ${WEEKDAY_LABELS[day]}` };
}

/** Day view (§16): takes EVERY lesson off one weekday at once (the other days and the files stay). */
export async function clearDay(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requireAdmin();
  const day = form.get("day");
  if (!isWeekday(day)) return { ok: false, error: "Unknown day." };
  const bit = dayBit(day);
  const changed = await getDb()
    .update(schema.assets)
    .set({ days: sql`${schema.assets.days} & ${ALL_DAYS & ~bit}` })
    .where(and(eq(schema.assets.kind, "lesson"), ne(sql`${schema.assets.days} & ${bit}`, 0)))
    .returning({ id: schema.assets.id });
  await replanAutoDays();
  revalidatePath(LIBRARY);
  revalidatePath(TIMELINE);
  revalidateTag(SCHEDULE_TAG);
  return { ok: true, message: `Removed ${changed.length} lesson${changed.length === 1 ? "" : "s"} from ${WEEKDAY_LABELS[day]}` };
}

export async function deleteAsset(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requireAdmin();
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id)) return { ok: false, error: "Unknown item." };

  const db = getDb();
  const [asset] = await db
    .select({ blobUrl: schema.assets.blobUrl, isStationBed: schema.assets.isStationBed })
    .from(schema.assets)
    .where(eq(schema.assets.id, id))
    .limit(1);
  if (!asset) return { ok: true };
  if (asset.isStationBed) return { ok: false, error: "The station bed heals gaps, so it can't be deleted." };

  // Timeline slots pointing here become NULL (ON DELETE SET NULL) and air the station bed.
  await db.delete(schema.assets).where(eq(schema.assets.id, id));
  await purgeLevelMismatches();
  await replanAutoDays(); // leaves the rotation cleanly; later hours re-plan without it
  try {
    await deleteBlob(asset.blobUrl);
  } catch {
    // The row is gone; an orphaned file costs storage only.
  }
  revalidatePath(LIBRARY);
  revalidatePath(TIMELINE);
  revalidateTag(SCHEDULE_TAG);
  return { ok: true };
}
