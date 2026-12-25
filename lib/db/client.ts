// Opens Turso (libSQL). Used by Next code and by scripts run with plain Node: relative ".ts" imports only.
import { createRequire } from "node:module";
import { createClient, type Client } from "@libsql/client/http";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import { drizzle } from "drizzle-orm/libsql/http";
import * as schema from "./schema.ts";
import { countUsage } from "./usage-meter.ts";

export type Db = LibSQLDatabase<typeof schema>;

/** libsql:// or https:// = Turso over plain HTTPS; file: = a local database, for tests and trying things out. */
export function openDatabase(url: string, authToken?: string): { db: Db; client: Client } {
  let client: Client;
  if (url.startsWith("file:")) {
    // The local engine is a native module: loaded only here, so the website never needs it.
    const local = createRequire(import.meta.url)("@libsql/client") as { createClient: typeof createClient };
    client = local.createClient({ url });
  } else {
    client = createClient({ url: url.replace(/^libsql:/, "https:"), authToken, fetch: countUsage(fetch) });
  }
  return { db: drizzle(client, { schema }) as unknown as Db, client };
}
