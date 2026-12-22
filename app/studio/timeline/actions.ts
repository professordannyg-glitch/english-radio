"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { SCHEDULE_TAG } from "@/lib/station";
import { and, eq, ne } from "drizzle-orm";
import { requireAdmin } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { dayClock, type PlannedSlot } from "@/lib/scheduler";
import { replanAutoDays, setAutoDailySetting } from "@/lib/auto-days";
import { knownAssets } from "@/lib/level-guard";
import { sanitizeSlots } from "@/lib/timeline";

export type SaveResult = { ok: true; templateId: string; message: string } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMELINE = "/studio/timeline";
const CHUNK = 1000;

/** Replaces ALL of a template's segments in one batch (atomic on Neon HTTP): delete every old row, then insert.
 * Nothing from the previous day survives a save (CLAUDE.md §13). */
async function replaceSegments(templateId: string, slots: PlannedSlot[], extra: ReturnType<typeof updateTemplate>[] = []) {
  const db = getDb();
  const rows = slots.map((s, position) => ({
    templateId,
    position,
    kind: s.kind,
    assetId: s.assetId,
    startSec: s.startSec,
    durationSec: s.durationSec,
  }));
  const inserts = [];
  for (let i = 0; i < rows.length; i += CHUNK) inserts.push(db.insert(schema.templateSegments).values(rows.slice(i, i + CHUNK)));
  await db.batch([
    db.delete(schema.templateSegments).where(eq(schema.templateSegments.templateId, templateId)),
    ...inserts,
    ...extra,
  ]);
}

function updateTemplate(id: string, set: Partial<typeof schema.templates.$inferInsert>) {
  return getDb().update(schema.templates).set(set).where(eq(schema.templates.id, id));
}

function todayIndex(): number {
  return dayClock(Date.now(), serverEnv.station().epochUTCms).dayIndex;
}

export async function saveTemplate(input: {
  templateId: string | null;
  name: string;
  slots: unknown;
  makeDefault: boolean;
}): Promise<SaveResult> {
  await requireAdmin();
  const name = input.name.trim().slice(0, 80);
  if (!name) return { ok: false, error: "Give the template a name." };
  const parsed = sanitizeSlots(input.slots, await knownAssets());
  if (!parsed.ok) return parsed;

  const db = getDb();
  let templateId = input.templateId;
  if (templateId) {
    if (!UUID.test(templateId)) return { ok: false, error: "Unknown template." };
    const [existing] = await db
      .select({ isOverride: schema.templates.isOverride })
      .from(schema.templates)
      .where(eq(schema.templates.id, templateId))
      .limit(1);
    if (!existing || existing.isOverride) return { ok: false, error: "That template no longer exists." };
  } else {
    const [created] = await db.insert(schema.templates).values({ name }).returning({ id: schema.templates.id });
    if (!created) return { ok: false, error: "Couldn't create the template." };
    templateId = created.id;
  }

  const extra = [updateTemplate(templateId, { name, updatedAt: new Date(), ...(input.makeDefault ? { isDefault: true } : {}) })];
  if (input.makeDefault) {
    extra.push(
      db
        .update(schema.templates)
        .set({ isDefault: false })
        .where(and(eq(schema.templates.isDefault, true), ne(schema.templates.id, templateId))),
    );
  }
  await replaceSegments(templateId, parsed.slots, extra);
  revalidatePath(TIMELINE);
  revalidateTag(SCHEDULE_TAG);
  return { ok: true, templateId, message: input.makeDefault ? `Saved "${name}" as the default day` : `Saved "${name}"` };
}

/** Today-only override: a hidden template linked to today's dayIndex. */
export async function saveTodayOverride(input: { slots: unknown }): Promise<SaveResult> {
  await requireAdmin();
  const parsed = sanitizeSlots(input.slots, await knownAssets());
  if (!parsed.ok) return parsed;

  const db = getDb();
  const dayIndex = todayIndex();
  const [existing] = await db
    .select({ templateId: schema.dayOverrides.templateId })
    .from(schema.dayOverrides)
    .where(eq(schema.dayOverrides.dayIndex, dayIndex))
    .limit(1);

  let templateId = existing?.templateId;
  if (!templateId) {
    const [created] = await db
      .insert(schema.templates)
      .values({ name: `Override for day ${dayIndex}`, isOverride: true })
      .returning({ id: schema.templates.id });
    if (!created) return { ok: false, error: "Couldn't create the override." };
    templateId = created.id;
    await db.insert(schema.dayOverrides).values({ dayIndex, templateId }).onConflictDoNothing();
  }
  await replaceSegments(templateId, parsed.slots, [updateTemplate(templateId, { updatedAt: new Date() })]);
  revalidatePath(TIMELINE);
  revalidateTag(SCHEDULE_TAG);
  return { ok: true, templateId, message: "Saved today's override. It airs until midnight." };
}

export async function removeTodayOverride(): Promise<SaveResult> {
  await requireAdmin();
  const db = getDb();
  const [existing] = await db
    .select({ templateId: schema.dayOverrides.templateId })
    .from(schema.dayOverrides)
    .where(eq(schema.dayOverrides.dayIndex, todayIndex()))
    .limit(1);
  if (existing) await db.delete(schema.templates).where(eq(schema.templates.id, existing.templateId)); // cascades
  revalidatePath(TIMELINE);
  revalidateTag(SCHEDULE_TAG);
  return { ok: true, templateId: existing?.templateId ?? "", message: "Today follows the default template again." };
}

/** Auto-program every day with shuffle-bag rotation (on), or repeat the default template daily (off). */
export async function setAutoDaily(input: { on: boolean }): Promise<SaveResult> {
  await requireAdmin();
  await setAutoDailySetting(input.on);
  await replanAutoDays(); // weeks advance only while this is on (§19)
  revalidatePath(TIMELINE);
  revalidateTag(SCHEDULE_TAG);
  return {
    ok: true,
    templateId: "",
    message: input.on
      ? "Every day is now auto-programmed with rotation. The switch happens at the top of the next hour."
      : "The default template now repeats every day.",
  };
}
