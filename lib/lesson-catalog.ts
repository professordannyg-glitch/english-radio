// Public list of lessons for "Request a Script", grouped by level. Cached like the schedule (§4: listener traffic
// never wakes the database) and refreshed by the same "schedule" tag that every Library change revalidates.
import { unstable_cache } from "next/cache";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { SCHEDULE_TAG } from "@/lib/station";
import type { Level } from "@/lib/scheduler";

export interface CatalogLesson {
  id: string;
  title: string;
  level: Level;
}

async function loadCatalog(): Promise<CatalogLesson[]> {
  const rows = await getDb()
    .select({ id: schema.assets.id, title: schema.assets.title, level: schema.assets.level })
    .from(schema.assets)
    .where(and(eq(schema.assets.kind, "lesson"), isNotNull(schema.assets.level)))
    .orderBy(asc(schema.assets.title));
  return rows.flatMap((r) => (r.level ? [{ id: r.id, title: r.title, level: r.level }] : []));
}

const cachedCatalog = unstable_cache(loadCatalog, ["lesson-catalog-v1", serverEnv.deploymentId()], {
  tags: [SCHEDULE_TAG],
  revalidate: 6 * 3600,
});

/** Lessons listeners can request scripts for; [] if the database is unreachable. */
export async function getLessonCatalog(): Promise<CatalogLesson[]> {
  try {
    return await cachedCatalog();
  } catch (error) {
    console.error("[catalog] could not load lessons:", error instanceof Error ? error.message : error);
    return [];
  }
}
