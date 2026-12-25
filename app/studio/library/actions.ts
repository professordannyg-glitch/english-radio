"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { SCHEDULE_TAG } from "@/lib/station";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { requireAdmin } from "@/lib/auth";
import { deleteBlob, getOwnBlob, probeAudio } from "@/lib/blob";
import { getDb, schema } from "@/lib/db";
import { replanAutoDays } from "@/lib/auto-days";
import { purgeLevelMismatches } from "@/lib/level-guard";
import {
  LEVELLED_KINDS,
  assetFieldsFromProbe,
  filedAs,
  audioSizeWarning,
  isAudioMimeType,
  isUploadKind,
  nameMismatch,
  parseAssetPatch,
  parseDays,
  parseLevel,
  parseWeek,
} from "@/lib/library";
import { ALL_DAYS, WEEKDAYS, WEEKDAY_LABELS, dayBit, daysList, type Weekday } from "@/lib/scheduler";
import { importTranscripts, readImportFiles } from "@/lib/transcript-store";
import { TRANSCRIPT_TAG } from "@/lib/transcripts";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIBRARY = "/studio/library";
const TIMELINE = "/studio/timeline";

/** Every Studio page shows week warnings, so any Library change refreshes all of them. */
function refresh() {
  revalidatePath("/studio", "layout");
  revalidatePath(LIBRARY);
  revalidatePath(TIMELINE);
  revalidateTag(SCHEDULE_TAG);
}

/** A lesson whose prepared script is waiting in data/transcripts gets it at once (§19). Never fails an upload. */
async function attachPreparedTranscript(assetId: string, week: number, level: string, days: number): Promise<string | null> {
  try {
    const files = readImportFiles({ week, level, days: daysList(days), specials: true });
    const sum = await importTranscripts(getDb(), files, { onlyAssetId: assetId });
    if (sum.saved) revalidateTag(TRANSCRIPT_TAG);
    return sum.saved === 0 ? null : sum.proven > 0 ? "Added, with its transcript, sync proven" : "Added, with its transcript, but sync NOT proven";
  } catch (error) {
    console.error("[transcripts] could not attach a prepared script:", error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * After a group of uploads: the new audio joins the rotation and every page is refreshed. Once per group, never once per
 * file: each time reads the whole Library, and hundreds of uploads used up the database's free monthly transfer (§25).
 */
export async function finishUploads(): Promise<void> {
  await requireAdmin();
  await replanAutoDays();
  refresh();
}

/** Called by the upload panel after the browser finished uploading to Blob; the panel calls finishUploads after the group. */
export async function registerUpload(input: { url: string; kind: string; level?: string; days?: number; week?: number; fileName: string }): Promise<ActionResult> {
  await requireAdmin();
  if (!isUploadKind(input.kind)) return { ok: false, error: "Choose a valid kind." };
  const picked = parseLevel(input.level);
  if (picked === undefined) return { ok: false, error: "Choose a valid level." };
  const days = parseDays(input.days);
  if (days === undefined) return { ok: false, error: "Pick at least one day." };
  const week = parseWeek(input.week);
  if (!week) return { ok: false, error: "Choose a week (1 to 4)." };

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

  // Christmas songs stay songs, quotes take the level in their file name (§24).
  const { kind, level } = filedAs(input.kind, picked, [input.fileName, fields.title]);
  const problem =
    LEVELLED_KINDS.includes(kind) && level === null ? "Lessons and quotes need a level: they air only in hours of that level." : nameMismatch(input.fileName, kind, level);
  if (problem) {
    await deleteBlob(blob.url);
    return { ok: false, error: problem };
  }

  const { assets } = schema;
  // The same title twice in one week, day and level is nearly always a second upload of the same file.
  const [twin] = await getDb()
    .select({ id: assets.id })
    .from(assets)
    .where(and(eq(assets.kind, kind), eq(assets.title, fields.title), eq(assets.week, week), level ? eq(assets.level, level) : isNull(assets.level), ne(sql`${assets.days} & ${days}`, 0)))
    .limit(1);
  if (twin) {
    await deleteBlob(blob.url);
    return { ok: false, error: `"${fields.title}" is already in Week ${week} on this day. Not added again.` };
  }

  const [added] = await getDb()
    .insert(schema.assets)
    .values({
      kind,
      level,
      days,
      week,
      title: fields.title,
      artist: fields.artist,
      durationSec: fields.durationSec,
      blobUrl: blob.url,
      blobPathname: blob.pathname,
      mimeType: blob.contentType,
      sizeBytes: blob.size,
    })
    .onConflictDoNothing({ target: schema.assets.blobPathname })
    .returning({ id: schema.assets.id });
  const withScript = added && level && kind === "lesson" ? await attachPreparedTranscript(added.id, week, level, days) : null;
  return { ok: true, message: [withScript ?? "Added", warning].filter(Boolean).join(". ") };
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
  const patch = { ...(existing.isStationBed ? { title: parsed.value.title } : parsed.value), origin: null };
  await db.update(schema.assets).set(patch).where(eq(schema.assets.id, id));
  const v = parsed.value;
  if (!existing.isStationBed && v.kind === "lesson" && v.week && v.level) await attachPreparedTranscript(id, v.week, v.level, v.days);
  // Strict level matching: saved slots this edit made wrong are removed at once (they air the bed).
  const removed = await purgeLevelMismatches();
  await replanAutoDays();
  refresh();
  return {
    ok: true,
    message: removed
      ? `Saved. Removed ${removed} scheduled slot${removed === 1 ? "" : "s"} that no longer match their hour's level; run Auto-program to refill.`
      : "Saved",
  };
}

const isWeekday = (v: unknown): v is Weekday => typeof v === "string" && (WEEKDAYS as readonly string[]).includes(v);

/** Day view (§16): takes ONE item off ONE weekday. Its other days stay; the audio file is kept. An item taken off
 * its last day has no day (never airs) until a day is picked again in its editor. */
export async function removeFromDay(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requireAdmin();
  const id = String(form.get("id") ?? "");
  const day = form.get("day");
  if (!UUID.test(id) || !isWeekday(day)) return { ok: false, error: "Unknown item or day." };
  const keep = ALL_DAYS & ~dayBit(day);
  await getDb()
    .update(schema.assets)
    .set({ origin: null, days: sql`${schema.assets.days} & ${keep}` })
    .where(and(eq(schema.assets.id, id), eq(schema.assets.isStationBed, false)));
  await replanAutoDays(); // later hours re-plan without it on that day
  refresh();
  return { ok: true, message: `Removed from ${WEEKDAY_LABELS[day]}` };
}

/** Day view (§16): takes EVERY lesson of ONE week off one weekday at once (other weeks, other days and the files stay). */
export async function clearDay(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requireAdmin();
  const day = form.get("day");
  const week = parseWeek(form.get("week"));
  if (!isWeekday(day) || week === undefined) return { ok: false, error: "Unknown week or day." };
  const bit = dayBit(day);
  const changed = await getDb()
    .update(schema.assets)
    .set({ origin: null, days: sql`${schema.assets.days} & ${ALL_DAYS & ~bit}` })
    .where(and(eq(schema.assets.kind, "lesson"), week === null ? isNull(schema.assets.week) : eq(schema.assets.week, week), ne(sql`${schema.assets.days} & ${bit}`, 0)))
    .returning({ id: schema.assets.id });
  await replanAutoDays();
  refresh();
  return { ok: true, message: `Removed ${changed.length} lesson${changed.length === 1 ? "" : "s"} from ${week ? `Week ${week} ` : ""}${WEEKDAY_LABELS[day]}` };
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
  refresh();
  return { ok: true };
}
