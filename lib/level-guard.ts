// Strict level matching for saved days (CLAUDE.md §13). Server only: touches the database.
import { inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { PlannedSlot } from "@/lib/scheduler";
import { findLevelErrors, type KnownAsset } from "@/lib/timeline";

/** Every asset's kind, length and level: the facts the level check needs. */
export async function knownAssets(): Promise<Map<string, KnownAsset>> {
  const rows = await getDb()
    .select({ id: schema.assets.id, kind: schema.assets.kind, durationSec: schema.assets.durationSec, level: schema.assets.level })
    .from(schema.assets);
  return new Map(rows.map((r) => [r.id, { kind: r.kind, durationSec: r.durationSec, level: r.level }]));
}

/**
 * Deletes every saved segment (templates and today-only overrides) whose audio no longer matches its
 * hour's level, e.g. after the owner retags a lesson. The gap airs the silent station bed until the
 * owner re-runs Auto-program. Returns how many segments were removed.
 */
export async function purgeLevelMismatches(): Promise<number> {
  const db = getDb();
  const [rows, assets] = await Promise.all([
    db
      .select({
        id: schema.templateSegments.id,
        kind: schema.templateSegments.kind,
        assetId: schema.templateSegments.assetId,
        startSec: schema.templateSegments.startSec,
        durationSec: schema.templateSegments.durationSec,
      })
      .from(schema.templateSegments),
    knownAssets(),
  ]);
  const slots: PlannedSlot[] = rows;
  const stale = [...findLevelErrors(slots, assets)];
  for (let i = 0; i < stale.length; i += 1000) {
    await db.delete(schema.templateSegments).where(inArray(schema.templateSegments.id, stale.slice(i, i + 1000)));
  }
  return stale.length;
}

/** How many saved segments use each asset (for the Library's "scheduled" warning). */
export async function scheduledCounts(): Promise<Map<string, number>> {
  const rows = await getDb().select({ assetId: schema.templateSegments.assetId }).from(schema.templateSegments);
  const counts = new Map<string, number>();
  for (const r of rows) if (r.assetId) counts.set(r.assetId, (counts.get(r.assetId) ?? 0) + 1);
  return counts;
}
