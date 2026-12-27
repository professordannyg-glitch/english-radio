"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import {
  MAX_PENDING_PER_EMAIL,
  SCRIPT_OFFERS,
  joinTitles,
  parseScriptRequest,
  paymentNote,
  paypalPaymentUrl,
  referenceCode,
  type PaymentMethod,
  type ScriptOffer,
} from "@/lib/script-requests";

export type CreateRequestResult =
  | { ok: true; reference: string; lessonTitles: string[]; offer: ScriptOffer; paymentMethod: PaymentMethod; note: string; paypalUrl: string | null }
  | { ok: false; error: string };

/** Public: a listener asks for one lesson script, or five. Saved as "pending payment"; nothing is sent before the owner confirms payment. */
export async function createScriptRequest(raw: Record<string, unknown>): Promise<CreateRequestResult> {
  const parsed = parseScriptRequest(raw);
  if (!parsed.ok) return parsed;
  const { name, email, lessonIds, offer, paymentMethod } = parsed.value;
  try {
    const db = getDb();
    const found = await db
      .select({ id: schema.assets.id, title: schema.assets.title, level: schema.assets.level, kind: schema.assets.kind })
      .from(schema.assets)
      .where(inArray(schema.assets.id, lessonIds));
    const lessons = lessonIds.flatMap((id) => found.filter((l) => l.id === id && l.kind === "lesson"));
    if (lessons.length !== lessonIds.length) return { ok: false, error: "A lesson you chose is no longer available. Please choose another." };

    const dayAgo = new Date(Date.now() - 24 * 3600 * 1000);
    const [{ open } = { open: 0 }] = await db
      .select({ open: sql<number>`count(*)` })
      .from(schema.scriptRequests)
      .where(and(eq(schema.scriptRequests.email, email), eq(schema.scriptRequests.status, "pending_payment"), gt(schema.scriptRequests.createdAt, dayAgo)));
    if (open >= MAX_PENDING_PER_EMAIL) {
      return { ok: false, error: "You already have several requests waiting for payment. Please pay those first, or try again tomorrow." };
    }

    const lessonTitles = lessons.map((l) => l.title);
    const lessonLevel = lessons.every((l) => l.level === lessons[0]!.level) ? lessons[0]!.level : null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const reference = referenceCode(randomBytes(5));
      const [row] = await db
        .insert(schema.scriptRequests)
        .values({ reference, name, email, lessonId: lessonIds[0], lessonTitle: joinTitles(lessonTitles), lessonLevel, paymentMethod, priceUsd: SCRIPT_OFFERS[offer].usd })
        .onConflictDoNothing({ target: schema.scriptRequests.reference })
        .returning({ reference: schema.scriptRequests.reference });
      if (!row) continue; // reference collision: try another code
      revalidatePath("/studio/requests");
      const note = paymentNote(lessonTitles, reference);
      return { ok: true, reference, lessonTitles, offer, paymentMethod, note, paypalUrl: paymentMethod === "paypal" ? paypalPaymentUrl(note, offer) : null };
    }
    return { ok: false, error: "Couldn't save your request. Please try again." };
  } catch (error) {
    console.error("[script-request] could not save:", error instanceof Error ? error.message : error);
    return { ok: false, error: "Couldn't save your request right now. Please try again in a minute." };
  }
}
