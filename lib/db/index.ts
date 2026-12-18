import { neon } from "@neondatabase/serverless";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";
import { serverEnv } from "@/lib/env";
import * as schema from "@/lib/db/schema";

// Lazily created so `next build` works without DATABASE_URL. Node runtime only (never edge).
let client: NeonHttpDatabase<typeof schema> | null = null;

export function getDb(): NeonHttpDatabase<typeof schema> {
  client ??= drizzle(neon(serverEnv.databaseUrl()), { schema });
  return client;
}

export { schema };
