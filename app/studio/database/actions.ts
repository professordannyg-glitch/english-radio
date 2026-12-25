"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { neon } from "@neondatabase/serverless";
import { requireAdmin } from "@/lib/auth";
import { replanAutoDays } from "@/lib/auto-days";
import { getDb } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { COPY_STEP, copyOldDatabase, mergeOldDatabase, type OldQuery } from "@/lib/old-database";
import { stepDone } from "@/lib/rebuild-library";
import { SCHEDULE_TAG } from "@/lib/station";
import { TRANSCRIPT_TAG } from "@/lib/transcripts";

export type CopyActionResult = { state: "closed" | "more" | "done"; message: string } | { state: "failed"; message: string };

/** One stretch of the copy of the old Neon database (§26); the page calls again while it answers "more". */
export async function copyOld(): Promise<CopyActionResult> {
  await requireAdmin();
  const url = serverEnv.oldDatabaseUrl();
  if (!url) return { state: "failed", message: "The address of the old database (DATABASE_URL) is not on Vercel any more." };
  const db = getDb();
  try {
    const sql = neon(url);
    const query: OldQuery = (text, params) => sql.query(text, params) as Promise<Record<string, unknown>[]>;
    if (!(await stepDone(db, COPY_STEP))) {
      const r = await copyOldDatabase(db, query, 40_000);
      if (r.state === "closed") return { state: "closed", message: "The old database is still closed. Nothing is lost. Try again in January." };
      return { state: "more", message: r.state === "partial" ? `Copying… ${r.rows} more rows copied.` : "Everything is copied. Adding what only the old database knew…" };
    }
    const m = await mergeOldDatabase(db, (u) => fetch(u, { method: "HEAD" }).then((r) => r.ok, () => false));
    await replanAutoDays();
    revalidatePath("/studio", "layout");
    revalidateTag(TRANSCRIPT_TAG);
    revalidateTag(SCHEDULE_TAG);
    return { state: "done", message: m ? `Done: ${m.requestsAdded} script requests, ${m.transcriptsTaken} transcripts, ${m.approvalsTaken} approvals and ${m.added} items added.` : "Done. It was already copied." };
  } catch (error) {
    console.error("[old database]", error instanceof Error ? error.message : error);
    return { state: "failed", message: "The copy stopped. Nothing was lost; press the button again and it goes on from there." };
  }
}
