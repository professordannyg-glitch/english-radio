// How much of Turso's free plan is used, and the warning in the Studio long before a limit (CLAUDE.md §26).
// Rows are counted from Turso's own answers (lib/db/usage-meter.ts), so listeners cost nothing extra.
import { eq, sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import * as schema from "./db/schema.ts";
import { giveBack, takeUsage } from "./db/usage-meter.ts";

/** Turso's free plan, checked on turso.tech/pricing on 25 Dec 2026. Over any of them, the database stops until the next month. */
export const FREE_PLAN = { rowsRead: 500_000_000, rowsWritten: 10_000_000, bytes: 5 * 1024 ** 3 } as const;
/** The Studio warns at half, and in red at three quarters. */
export const WARN_AT = 0.5;
export const ALARM_AT = 0.75;

export interface DbUsage {
  month: string;
  rowsRead: number;
  rowsWritten: number;
  /** null when Turso didn't say. */
  bytes: number | null;
}

/** Turso's month is a calendar month in UTC. */
export const usageMonth = (nowUTCms: number) => new Date(nowUTCms).toISOString().slice(0, 7);

/** Adds what this server counted to the month's total. Never throws: counting must not break anything. */
export async function flushUsage(db: Db, nowUTCms = Date.now()): Promise<void> {
  const rows = takeUsage();
  if (rows.read + rows.written === 0) return;
  const u = schema.dbUsage;
  try {
    await db
      .insert(u)
      .values({ month: usageMonth(nowUTCms), rowsRead: rows.read, rowsWritten: rows.written })
      .onConflictDoUpdate({ target: u.month, set: { rowsRead: sql`${u.rowsRead} + ${rows.read}`, rowsWritten: sql`${u.rowsWritten} + ${rows.written}` } });
  } catch {
    giveBack(rows);
  }
}

export async function loadUsage(db: Db, nowUTCms = Date.now()): Promise<DbUsage> {
  const month = usageMonth(nowUTCms);
  const [row] = await db.select().from(schema.dbUsage).where(eq(schema.dbUsage.month, month)).limit(1);
  let bytes: number | null = null;
  try {
    const [size] = await db.all<{ bytes: number }>(sql`select page_count * page_size as bytes from pragma_page_count(), pragma_page_size()`);
    bytes = size?.bytes ?? null;
  } catch {
    // Not every server answers this; the Turso website always shows it.
  }
  return { month, rowsRead: row?.rowsRead ?? 0, rowsWritten: row?.rowsWritten ?? 0, bytes };
}

export interface UsagePart {
  label: string;
  used: number;
  limit: number;
  share: number;
}
export interface UsageState {
  level: "ok" | "warn" | "alarm";
  parts: UsagePart[];
}

export function usageState(u: DbUsage): UsageState {
  const parts = [
    { label: "Rows read this month", used: u.rowsRead, limit: FREE_PLAN.rowsRead },
    { label: "Rows written this month", used: u.rowsWritten, limit: FREE_PLAN.rowsWritten },
    ...(u.bytes === null ? [] : [{ label: "Space", used: u.bytes, limit: FREE_PLAN.bytes }]),
  ].map((p) => ({ ...p, share: p.used / p.limit }));
  const top = Math.max(...parts.map((p) => p.share));
  return { level: top >= ALARM_AT ? "alarm" : top >= WARN_AT ? "warn" : "ok", parts };
}
