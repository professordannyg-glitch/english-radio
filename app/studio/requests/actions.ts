"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { requireAdmin } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { nextStatus, type StatusAction } from "@/lib/script-requests";

export type RequestActionResult = { ok: true } | { ok: false; error: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS: readonly StatusAction[] = ["mark_paid", "mark_sent", "undo"];

/** Owner only: Paid / Sent / Undo on one request. */
export async function changeRequestStatus(id: string, action: StatusAction): Promise<RequestActionResult> {
  await requireAdmin();
  if (!UUID.test(id) || !ACTIONS.includes(action)) return { ok: false, error: "Unknown request." };
  const db = getDb();
  const [row] = await db.select({ status: schema.scriptRequests.status }).from(schema.scriptRequests).where(eq(schema.scriptRequests.id, id)).limit(1);
  if (!row) return { ok: false, error: "That request no longer exists." };
  const next = nextStatus(row.status, action);
  if (!next.ok) return next;
  const now = new Date();
  await db
    .update(schema.scriptRequests)
    .set({
      status: next.status,
      paidAt: next.status === "pending_payment" ? null : next.status === "paid" && action === "mark_paid" ? now : undefined,
      sentAt: next.status === "sent" ? now : null,
    })
    .where(eq(schema.scriptRequests.id, id));
  revalidatePath("/studio/requests");
  return { ok: true };
}
