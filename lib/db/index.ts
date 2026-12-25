import { serverEnv } from "@/lib/env";
import { openDatabase, type Db } from "@/lib/db/client";
import { storeUsageWith } from "@/lib/db/usage-meter";
import { flushUsage } from "@/lib/db-usage";
import * as schema from "@/lib/db/schema";

// Lazily created so `next build` works without a database. Node runtime only (never edge).
let db: Db | null = null;

export function getDb(): Db {
  if (db) return db;
  const opened = openDatabase(serverEnv.tursoUrl(), serverEnv.tursoToken()).db;
  storeUsageWith(() => flushUsage(opened));
  return (db = opened);
}

/** Tests put their own local database here. */
export function useDatabase(own: Db | null): void {
  db = own;
}

export { schema };
export type { Db };
