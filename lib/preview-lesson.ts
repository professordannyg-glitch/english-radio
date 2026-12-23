// One lesson for the Studio's sync preview (CLAUDE.md §21). Server only, admin pages only.
import { eq } from "drizzle-orm";
import type { PreviewLesson } from "@/components/studio/sync-preview";
import { getDb, schema } from "@/lib/db";
import { doubtRows } from "@/lib/sync-approval";

export async function loadPreviewLesson(id: string): Promise<PreviewLesson | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { assets, lessonTranscripts: t } = schema;
  const [row] = await getDb()
    .select({ id: assets.id, title: assets.title, kind: assets.kind, url: assets.blobUrl, version: t.version, estimated: t.estimatedLines, proven: t.syncProvenVersion, lines: t.lines, doubts: t.doubts })
    .from(assets)
    .leftJoin(t, eq(t.assetId, assets.id))
    .where(eq(assets.id, id))
    .limit(1);
  if (!row || row.kind !== "lesson") return null;
  const estimated = (row.estimated ?? 0) > 0;
  return {
    id: row.id, title: row.title, url: row.url, version: row.version, estimated,
    waiting: row.version !== null && !estimated && row.proven !== row.version,
    doubts: doubtRows(row.lines ?? [], row.doubts ?? []),
  };
}
