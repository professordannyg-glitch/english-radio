// The old Neon database, copied to Turso the first time it answers again (CLAUDE.md §26). Two steps, each repeatable:
// 1. every table is stored in old_database_copy exactly as Neon returns it (never edited afterwards), and counted;
// 2. what only Neon knew is added to the Library: script requests, the owner's own edits and approvals, exact details.
// Neon is only read. Nothing the owner changed since the move is overwritten. Plain Node loads this too.
import { gunzipSync, gzipSync } from "node:zlib";
import { eq, sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import * as schema from "./db/schema.ts";
import { countLibrary, stepDone, type LibraryCounts } from "./rebuild-library.ts";
import { scriptHash } from "./script-hash.ts";
import { CLEAN_PREFIX } from "./spoken-names.ts";

/** Runs one read on Neon. */
export type OldQuery = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;
type Row = Record<string, unknown>;

export const COPY_STEP = "old-database-copied";
export const MERGE_STEP = "old-database-merged";

const KEYS: Record<string, string> = {
  users: "id", assets: "id", templates: "id", template_segments: "id", day_overrides: "id", station_days: "day_index",
  station_weeks: "day_index, from_sec", station_settings: "id", script_requests: "id", lesson_transcripts: "asset_id", listen_heartbeats: "id",
};
/** Transcripts are long (about 100 KB a row), everything else is short. */
const pageOf = (table: string) => (table === "lesson_transcripts" ? 25 : 1500);

/** Neon's free plan refuses everything with HTTP 402 until its month begins again. */
export const isClosed = (error: unknown) => [error, (error as { cause?: unknown })?.cause, (error as { sourceError?: unknown })?.sourceError].map(String).join(" ").includes("402");

export type CopyResult = { state: "closed" } | { state: "partial"; rows: number } | { state: "done"; tables: Record<string, number> };

/** Copies the next pages until done or out of time; the next call goes on from there. */
export async function copyOldDatabase(db: Db, query: OldQuery, budgetMs = 240_000): Promise<CopyResult> {
  const copy = schema.oldDatabaseCopy;
  const until = Date.now() + budgetMs;
  try {
    const names = (await query("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name")).map((r) => String(r.table_name));
    const stored = await db.select({ table: copy.tableName, part: copy.part, rows: copy.rowCount }).from(copy);
    const tables: Record<string, number> = {};
    let moved = 0;
    for (const table of names) {
      const id = `"${table.replaceAll('"', '""')}"`;
      const total = Number((await query(`select count(*) as n from ${id}`))[0]?.n ?? 0);
      const parts = stored.filter((s) => s.table === table);
      let have = parts.reduce((n, p) => n + p.rows, 0);
      let part = parts.length;
      while (have < total) {
        if (Date.now() > until) return { state: "partial", rows: moved };
        const rows = await query(`select row_to_json(t)::text as j from (select * from ${id} order by ${KEYS[table] ?? "ctid"} limit ${pageOf(table)} offset ${have}) t`);
        if (rows.length === 0) break;
        const data = gzipSync(`[${rows.map((r) => String(r.j)).join(",")}]`).toString("base64");
        await db.insert(copy).values({ tableName: table, part: part++, rowCount: rows.length, data });
        have += rows.length;
        moved += rows.length;
      }
      if (have !== total) throw new Error(`${table}: Neon has ${total} rows, ${have} were copied`);
      tables[table] = total;
    }
    await db.insert(schema.migrationLog).values({ step: COPY_STEP, report: { tables } }).onConflictDoNothing();
    return { state: "done", tables };
  } catch (error) {
    if (isClosed(error)) return { state: "closed" };
    throw error;
  }
}

/** The copied rows, one stored part at a time: all transcripts together would not fit in a small server. */
async function* readParts(db: Db, table: string): AsyncGenerator<Row[]> {
  const copy = schema.oldDatabaseCopy;
  const parts = await db.select({ part: copy.part }).from(copy).where(eq(copy.tableName, table)).orderBy(copy.part);
  for (const { part } of parts) {
    const [row] = await db.select({ data: copy.data }).from(copy).where(sql`${copy.tableName} = ${table} and ${copy.part} = ${part}`);
    yield JSON.parse(gunzipSync(Buffer.from(row!.data, "base64")).toString("utf8")) as Row[];
  }
}

async function readCopy(db: Db, table: string): Promise<Row[]> {
  const out: Row[] = [];
  for await (const rows of readParts(db, table)) out.push(...rows);
  return out;
}

const text = (v: unknown) => (v === null || v === undefined ? null : String(v));
const date = (v: unknown) => (v ? new Date(String(v)) : null);

export interface MergeReport {
  before: LibraryCounts;
  after: LibraryCounts;
  detailsCorrected: number;
  added: number;
  keptOwnersChanges: number;
  /** In Neon, but the audio file is no longer in storage (deleted since). They stay in the copy. */
  fileGone: string[];
  transcriptsTaken: number;
  approvalsTaken: number;
  requestsAdded: number;
  templatesAdded: number;
}

/** Adds what only Neon knew. `fileExists` asks storage, so audio the owner deleted since does not come back. */
export async function mergeOldDatabase(db: Db, fileExists: (url: string) => Promise<boolean>): Promise<MergeReport | null> {
  if (await stepDone(db, MERGE_STEP)) return null;
  const { assets: a, lessonTranscripts: t, scriptRequests, templates, templateSegments } = schema;
  const before = await countLibrary(db);
  const r: MergeReport = { before, after: before, detailsCorrected: 0, added: 0, keptOwnersChanges: 0, fileGone: [], transcriptsTaken: 0, approvalsTaken: 0, requestsAdded: 0, templatesAdded: 0 };

  // Audio: the file's address says which item is which; ids may differ.
  const library = await db.select({ id: a.id, path: a.blobPathname, origin: a.origin, title: a.title, level: a.level }).from(a);
  const mine = new Map(library.map((x) => [x.path, x]));
  // A lesson that plays its copy without the spoken names (§29) has another address: known by level and title, never added twice.
  const titled = (level: unknown, title: unknown) => `${String(level)} ${String(title).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
  const cleaned = new Map(library.filter((x) => x.path.startsWith(CLEAN_PREFIX)).map((x) => [titled(x.level, x.title), x]));
  const idOf = new Map<string, string>();
  const corrections = [];
  for (const o of await readCopy(db, "assets")) {
    const path = String(o.blob_pathname);
    const details = {
      kind: o.kind as schema.AssetKind, level: o.level as schema.AssetLevel | null, days: Number(o.days), week: o.week === null ? null : Number(o.week),
      title: String(o.title), artist: text(o.artist), durationSec: Number(o.duration_sec), weight: Number(o.weight), createdAt: date(o.created_at) ?? new Date(), origin: null,
    };
    const own = mine.get(path) ?? cleaned.get(titled(o.level, o.title));
    if (own) {
      idOf.set(String(o.id), own.id);
      if (own.origin !== "rebuilt") r.keptOwnersChanges++;
      else {
        corrections.push(db.update(a).set(details).where(eq(a.id, own.id)));
        r.detailsCorrected++;
      }
    } else if (await fileExists(String(o.blob_url))) {
      await db.insert(a).values({ id: String(o.id), ...details, blobUrl: String(o.blob_url), blobPathname: path, mimeType: String(o.mime_type), sizeBytes: Number(o.size_bytes), isStationBed: false }).onConflictDoNothing();
      idOf.set(String(o.id), String(o.id));
      r.added++;
    } else r.fileGone.push(String(o.title));
  }

  for (let i = 0; i < corrections.length; i += 100) {
    const [first, ...rest] = corrections.slice(i, i + 100);
    if (first) await db.batch([first, ...rest]);
  }

  // Transcripts: the owner's own text and approvals win over an untouched import; work done since the move wins over both.
  const now = new Map((await db.select({ id: t.assetId, version: t.version, origin: t.origin, proven: t.syncProvenVersion }).from(t)).map((x) => [x.id, x]));
  for await (const rows of readParts(db, "lesson_transcripts")) for (const o of rows) {
    const id = idOf.get(String(o.asset_id));
    const source = String(o.source);
    if (!id || source.includes("\uFFFD")) continue;
    const own = now.get(id);
    if (own && own.origin !== "import") continue;
    const proof = { syncProvenVersion: text(o.sync_proven_version), syncProof: text(o.sync_proof) };
    if (own && own.version === o.version) {
      if (proof.syncProvenVersion === o.version && own.proven !== o.version) {
        await db.update(t).set(proof).where(eq(t.assetId, id));
        r.approvalsTaken++;
      }
      continue;
    }
    const row = {
      lines: o.lines as schema.StoredTranscriptLine[], source, sourceHash: scriptHash(source), origin: null, version: String(o.version),
      hasPortuguese: o.has_portuguese === true, estimatedLines: Number(o.estimated_lines), ...proof, doubts: (o.doubts ?? []) as schema.StoredDoubt[], updatedAt: date(o.updated_at) ?? new Date(),
    };
    await db.insert(t).values({ assetId: id, ...row }).onConflictDoUpdate({ target: t.assetId, set: row });
    r.transcriptsTaken++;
  }

  for (const o of await readCopy(db, "script_requests")) {
    const done = await db
      .insert(scriptRequests)
      .values({
        id: String(o.id), reference: String(o.reference), name: String(o.name), email: String(o.email), lessonId: idOf.get(String(o.lesson_id)) ?? null,
        lessonTitle: String(o.lesson_title), lessonLevel: o.lesson_level as schema.AssetLevel | null, paymentMethod: o.payment_method as "paypal" | "pix",
        priceUsd: Number(o.price_usd), status: o.status as "pending_payment" | "paid" | "sent", createdAt: date(o.created_at) ?? new Date(), paidAt: date(o.paid_at), sentAt: date(o.sent_at),
      })
      .onConflictDoNothing()
      .returning({ id: scriptRequests.id });
    r.requestsAdded += done.length;
  }

  // The owner's own templates; automatic days are planned anew and stay in the copy.
  const names = new Set((await db.select({ name: templates.name }).from(templates).where(eq(templates.isOverride, false))).map((x) => x.name));
  const own = (await readCopy(db, "templates")).filter((o) => o.is_override !== true && !names.has(String(o.name)));
  if (own.length) {
    const segments = await readCopy(db, "template_segments");
    for (const o of own) {
      await db.insert(templates).values({ id: String(o.id), name: String(o.name), isDefault: false, isOverride: false, createdAt: date(o.created_at) ?? new Date(), updatedAt: date(o.updated_at) ?? new Date() }).onConflictDoNothing();
      const rows = segments
        .filter((s) => s.template_id === o.id)
        .map((s) => ({ id: String(s.id), templateId: String(o.id), position: Number(s.position), kind: s.kind as schema.AssetKind, assetId: idOf.get(String(s.asset_id)) ?? null, startSec: Number(s.start_sec), durationSec: Number(s.duration_sec) }));
      for (let i = 0; i < rows.length; i += 500) await db.insert(templateSegments).values(rows.slice(i, i + 500)).onConflictDoNothing();
      r.templatesAdded++;
    }
  }

  r.after = await countLibrary(db);
  await db.insert(schema.migrationLog).values({ step: MERGE_STEP, report: { ...r } }).onConflictDoNothing();
  return r;
}
