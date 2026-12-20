"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, gt, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import {
  MAX_PENDING_PER_EMAIL,
  SCRIPT_PRICE_USD,
  parseScriptRequest,
  paymentNote,
  paypalPaymentUrl,
  referenceCode,
  type PaymentMethod,
} from "@/lib/script-requests";

export type CreateRequestResult =
  | { ok: true; reference: string; lessonTitle: string; paymentMethod: PaymentMethod; note: string; paypalUrl: string | null }
  | { ok: false; error: string };

/** Public: a listener asks for a lesson script. Saved as "pending payment"; nothing is sent before the owner confirms payment. */
export async function createScriptRequest(raw: Record<string, unknown>): Promise<CreateRequestResult> {
  const parsed = parseScriptRequest(raw);
  if (!parsed.ok) return parsed;
  const { name, email, lessonId, paymentMethod } = parsed.value;
  try {
    const db = getDb();
    const [lesson] = await db
      .select({ title: schema.assets.title, level: schema.assets.level, kind: schema.assets.kind })
      .from(schema.assets)
      .where(eq(schema.assets.id, lessonId))
      .limit(1);
    if (!lesson || lesson.kind !== "lesson") return { ok: false, error: "That lesson is no longer available. Please choose another." };

    const dayAgo = new Date(Date.now() - 24 * 3600 * 1000);
    const [{ open } = { open: 0 }] = await db
      .select({ open: sql<number>`count(*)::int` })
      .from(schema.scriptRequests)
      .where(and(eq(schema.scriptRequests.email, email), eq(schema.scriptRequests.status, "pending_payment"), gt(schema.scriptRequests.createdAt, dayAgo)));
    if (open >= MAX_PENDING_PER_EMAIL) {
      return { ok: false, error: "You already have several requests waiting for payment. Please pay those first, or try again tomorrow." };
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const reference = referenceCode(randomBytes(5));
      const [row] = await db
        .insert(schema.scriptRequests)
        .values({ reference, name, email, lessonId, lessonTitle: lesson.title, lessonLevel: lesson.level, paymentMethod, priceUsd: SCRIPT_PRICE_USD })
        .onConflictDoNothing({ target: schema.scriptRequests.reference })
        .returning({ reference: schema.scriptRequests.reference });
      if (!row) continue; // reference collision: try another code
      revalidatePath("/studio/requests");
      const note = paymentNote(lesson.title, reference);
      return { ok: true, reference, lessonTitle: lesson.title, paymentMethod, note, paypalUrl: paymentMethod === "paypal" ? paypalPaymentUrl(note) : null };
    }
    return { ok: false, error: "Couldn't save your request. Please try again." };
  } catch (error) {
    console.error("[script-request] could not save:", error instanceof Error ? error.message : error);
    return { ok: false, error: "Couldn't save your request right now. Please try again in a minute." };
  }
}
