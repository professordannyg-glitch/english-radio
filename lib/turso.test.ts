import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";
import backup from "../data/backup/library.json";
import { ensureAutoDay, replanAutoDays } from "./auto-days";
import { refreshedBackup } from "./backup-refresh";
import { createBackupStation, type BackupLibrary } from "./backup-station";
import { openDatabase, type Db } from "./db/client";
import * as schema from "./db/schema";
import { useDatabase } from "./db/index";
import { rowsIn, takeUsage, giveBack } from "./db/usage-meter";
import { FREE_PLAN, flushUsage, loadUsage, usageMonth, usageState } from "./db-usage";
import { copyOldDatabase, mergeOldDatabase, type OldQuery } from "./old-database";
import { countLibrary, countRebuildFile, readRebuildFile, rebuildLibrary } from "./rebuild-library";
import { DAY_SEC, LEVELS, auditRepeats, buildDay, dayFits, levelAt, validateDay, weekdayOf, type PlannedSlot } from "./scheduler";
import { scriptHash } from "./script-hash";
import { specialOfDay, specialOfTitle } from "./specials";
import { loadReadiness, weeksForDay } from "./week-state";

const EPOCH = Date.UTC(2026, 0, 1, 3);
process.env.STATION_EPOCH_UTC_MS = String(EPOCH);
process.env.STATION_TZ = "America/Sao_Paulo";
const at = (day: number, sec = 1) => EPOCH + (day * DAY_SEC + sec) * 1000;

async function empty(): Promise<Db> {
  const { db } = openDatabase(`file:${join(mkdtempSync(join(tmpdir(), "turso-")), "t.db")}`);
  await migrate(db, { migrationsFolder: "drizzle-turso" });
  return db;
}
const asset = (id: string, more: Partial<typeof schema.assets.$inferInsert> = {}): typeof schema.assets.$inferInsert => ({
  id, kind: "lesson", level: "beginner", days: 1, week: 1, title: `Lesson ${id}`, durationSec: 700, blobUrl: `https://x/audio/lesson/${id}.mp3`, blobPathname: `audio/lesson/${id}.mp3`, mimeType: "audio/mpeg", sizeBytes: 10, ...more,
});
const script = (assetId: string, version: string, source = `text ${version}`) => ({ assetId, lines: [{ startSec: 0, endSec: 1, speaker: "Denny", en: "Hi", pt: "Oi" }], source, sourceHash: scriptHash(source), version, hasPortuguese: true });

describe("THE LIBRARY IN TURSO", () => {
  let db: Db;
  const file = readRebuildFile();
  beforeAll(async () => {
    db = await empty();
    useDatabase(db);
    // Week 4's sync is proven on the uploaded MP3s themselves; a test must not download hundreds of them.
    vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
    await rebuildLibrary(db);
    vi.unstubAllGlobals();
  }, 240_000);

  it("holds every audio file of the storage, counted per week and kind", async () => {
    expect(file.assets).toHaveLength(2696);
    expect(new Set(file.assets.map((x) => x.path)).size).toBe(2696);
    const c = await countLibrary(db);
    expect(c.total).toBe(2696);
    expect(c.assets).toEqual(countRebuildFile(file));
    // The old database's own numbers, from the deploy log of 24 December (Week 1's include 120 Christmas lessons).
    expect(c.assets).toMatchObject({ "week 1 lesson": 430 + 120, "week 2 lesson": 563, "week 3 lesson": 420, "no week lesson": 110, "week 2 station_id": 112, "week 2 phrase": 112, "week 3 station_id": 56, "week 3 phrase": 56 });
    for (const w of [1, 2, 3, 4]) expect(c.assets[`week ${w} quote`]).toBe(32);
    expect(c.assets["week 4 station_id"]).toBe(56);
    expect(c.assets["week 4 phrase"]).toBe(56);
    expect(c.transcripts).toBeGreaterThanOrEqual(1533);
    expect(c.provenTranscripts).toBeGreaterThanOrEqual(1533);
  }, 60_000);

  it("fills an existing Library only once", async () => {
    expect(await rebuildLibrary(db)).toBeNull();
  });

  it("Weeks 2 and 3 are Ready; Week 1 lacks the 3 minutes it always lacked", async () => {
    const r = await loadReadiness();
    expect(r[2].blockers).toEqual([]);
    expect(r[3].blockers).toEqual([]);
    expect(r[1].blockers).toHaveLength(1);
    expect(r[1].blockers[0]).toMatch(/Friday Intermediate.*3 min missing/);
  }, 60_000);

  it("has the same items as the backup, so changing over never changes what is on air", () => {
    const byId = new Map(file.assets.map((x) => [x.id, file.host + x.path]));
    for (const a of (backup as unknown as BackupLibrary).assets) expect(byId.get(a.id)).toBe(a.url.replace(/#.*/, ""));
  });

  it("plays every day from 26 December to 10 January by all the rules", async () => {
    const all = await db.select().from(schema.assets);
    const byId = new Map(all.map((a) => [a.id, a]));
    const bed = all.find((a) => a.isStationBed)!;
    for (let d = 359; d <= 374; d++) {
      const templateId = await ensureAutoDay(d, at(d));
      const slots: PlannedSlot[] = await db.select().from(schema.templateSegments).where(eq(schema.templateSegments.templateId, templateId!)).orderBy(asc(schema.templateSegments.position));
      const weeks = await weeksForDay(d);
      const week = d < 361 ? 1 : d < 368 ? 2 : 3;
      expect(weeks).toEqual([{ fromSec: 0, week }]);
      const day = buildDay(slots, byId, bed, weekdayOf(d, EPOCH), weeks, specialOfDay(d, EPOCH));
      expect(validateDay(day, byId, weekdayOf(d, EPOCH), weeks, null)).toEqual([]);
      expect(day.at(-1)!.endSec).toBe(DAY_SEC);
      expect(day.some((s) => specialOfTitle(s.title) !== null || s.kind === "music_bed")).toBe(false);
      expect(day.filter((s) => s.kind === "time")).toHaveLength(48);
      for (const s of day) if (s.kind === "lesson" || s.kind === "quote") expect(s.level).toBe(levelAt(s.startSec));
      for (const r of auditRepeats(slots)) expect(r.early).toBe(0);
      for (const l of LEVELS) {
        const pool = all.filter((a) => a.kind === "lesson" && a.week === week && a.level === l && dayFits(a, weekdayOf(d, EPOCH)) && specialOfTitle(a.title) === null);
        const aired = new Set(day.filter((s) => s.kind === "lesson" && s.level === l).map((s) => s.assetId));
        expect(aired.size).toBe(pool.length);
      }
    }
  }, 240_000);

  it("a new upload joins today without starting the day over", async () => {
    const day = 374;
    const slotsOf = async () => {
      const [t] = await db.select().from(schema.stationDays).where(eq(schema.stationDays.dayIndex, day));
      return db.select().from(schema.templateSegments).where(eq(schema.templateSegments.templateId, t!.templateId)).orderBy(asc(schema.templateSegments.position));
    };
    const before = (await slotsOf()).filter((s) => s.startSec < 36_000).map((s) => [s.startSec, s.assetId]);
    await db.insert(schema.assets).values(asset("11111111-1111-4111-8111-111111111111", { week: 3, days: 64, level: "beginner" }));
    await replanAutoDays(at(day, 35_000));
    const after = await slotsOf();
    expect(after.filter((s) => s.startSec < 36_000).map((s) => [s.startSec, s.assetId])).toEqual(before);
    expect(after.some((s) => s.assetId === "11111111-1111-4111-8111-111111111111")).toBe(true);
  }, 60_000);
});

describe("TURSO'S TABLES", () => {
  it("removes what belongs to a deleted item, even where foreign keys are off, and keeps the requests", async () => {
    const db = await empty();
    await db.run("PRAGMA foreign_keys = OFF");
    await db.insert(schema.assets).values(asset("a"));
    await db.insert(schema.lessonTranscripts).values(script("a", "v1"));
    const [t] = await db.insert(schema.templates).values({ name: "T" }).returning();
    await db.insert(schema.templateSegments).values({ templateId: t!.id, position: 0, kind: "lesson", assetId: "a", startSec: 0, durationSec: 700 });
    await db.insert(schema.stationDays).values({ dayIndex: 5, templateId: t!.id, rotation: { a: 1 } });
    await db.insert(schema.scriptRequests).values({ reference: "SR-1", name: "N", email: "e", lessonId: "a", lessonTitle: "Lesson a", paymentMethod: "pix", priceUsd: 5 });
    await db.delete(schema.assets).where(eq(schema.assets.id, "a"));
    expect(await db.select().from(schema.lessonTranscripts)).toEqual([]);
    expect((await db.select().from(schema.templateSegments))[0]!.assetId).toBeNull();
    const [r] = await db.select().from(schema.scriptRequests);
    expect(r).toMatchObject({ lessonId: null, lessonTitle: "Lesson a", status: "pending_payment" });
    expect(r!.createdAt).toBeInstanceOf(Date);
    await db.delete(schema.templates);
    expect(await db.select().from(schema.templateSegments)).toEqual([]);
    expect(await db.select().from(schema.stationDays)).toEqual([]);
  });
});

/** A stand-in for Neon: answers the three questions the copy asks. */
function neonWith(tables: Record<string, Record<string, unknown>[]>, fail?: () => unknown): OldQuery {
  return async (text) => {
    const stop = fail?.();
    if (stop) throw stop;
    if (text.includes("information_schema")) return Object.keys(tables).sort().map((table_name) => ({ table_name }));
    const table = /from "(\w+)"/.exec(text)![1]!;
    if (text.includes("count(*)")) return [{ n: String(tables[table]!.length) }];
    const [, limit, offset] = /limit (\d+) offset (\d+)/.exec(text)!;
    return tables[table]!.slice(+offset!, +offset! + +limit!).map((r) => ({ j: JSON.stringify(r) }));
  };
}
const old = (id: string, more: Record<string, unknown> = {}) => ({
  id: `neon-${id}`, kind: "lesson", level: "beginner", days: 2, week: 1, title: `Exact ${id}`, artist: null, duration_sec: 701, weight: 1,
  blob_url: `https://x/audio/lesson/${id}.mp3`, blob_pathname: `audio/lesson/${id}.mp3`, mime_type: "audio/mpeg", size_bytes: 10, is_station_bed: false, created_at: "2026-12-20T10:00:00.123+00:00", ...more,
});
const oldScript = (id: string, version: string, more: Record<string, unknown> = {}) => ({
  asset_id: `neon-${id}`, lines: [{ startSec: 0, endSec: 1, speaker: null, en: "E", pt: "P" }], source: `neon ${version}`, version, has_portuguese: true, estimated_lines: 0, sync_proven_version: null, sync_proof: null, doubts: [], updated_at: "2026-12-20T10:00:00+00:00", ...more,
});

describe("THE OLD NEON DATABASE", () => {
  it("while it is closed (402) nothing changes and nothing breaks", async () => {
    const db = await empty();
    expect(await copyOldDatabase(db, neonWith({}, () => new Error("Server error (HTTP status 402): exceeded the quota")))).toEqual({ state: "closed" });
    expect(await db.select().from(schema.oldDatabaseCopy)).toEqual([]);
    await expect(copyOldDatabase(db, neonWith({}, () => new Error("wrong password")))).rejects.toThrow("wrong password");
  });

  it("is copied completely, goes on after an interruption, and keeps every row as it was", async () => {
    const db = await empty();
    const rows = Array.from({ length: 60 }, (_, i) => oldScript(String(i), `v${i}`));
    const tables = { lesson_transcripts: rows, assets: Array.from({ length: 1700 }, (_, i) => old(String(i))), something_else: [{ a: 1 }] };
    let calls = 0;
    await expect(copyOldDatabase(db, neonWith(tables, () => (++calls === 6 ? new Error("connection lost") : null)))).rejects.toThrow("connection lost");
    expect(await copyOldDatabase(db, neonWith(tables))).toEqual({ state: "done", tables: { assets: 1700, lesson_transcripts: 60, something_else: 1 } });
    const parts = await db.select().from(schema.oldDatabaseCopy);
    expect(parts.filter((p) => p.tableName === "lesson_transcripts").reduce((n, p) => n + p.rowCount, 0)).toBe(60);
    expect(parts.filter((p) => p.tableName === "assets").reduce((n, p) => n + p.rowCount, 0)).toBe(1700);
  });

  it("knows a lesson that plays its copy without the spoken names (§29) and doesn't add it twice", async () => {
    const db = await empty();
    await db.insert(schema.assets).values([asset("a", { origin: "rebuilt", title: "Beginner-Viral-Milo", blobUrl: "https://x/clean.mp3", blobPathname: "audio/lesson/names-removed/Beginner-Viral-Milo-1.mp3" })]);
    await copyOldDatabase(db, neonWith({ assets: [old("a", { title: "Beginner Viral Milo" })] }));
    expect(await mergeOldDatabase(db, async () => true)).toMatchObject({ detailsCorrected: 1, added: 0 });
    expect(await db.select().from(schema.assets)).toMatchObject([{ id: "a", days: 2, blobUrl: "https://x/clean.mp3" }]);
  });

  it("adds what only Neon knew and never overwrites the owner's work since the move", async () => {
    const db = await empty();
    await db.insert(schema.assets).values([asset("a", { origin: "rebuilt" }), asset("b"), asset("c", { origin: "rebuilt" }), asset("d", { origin: "rebuilt" })]);
    await db.insert(schema.lessonTranscripts).values([
      { ...script("a", "v1"), origin: "import" }, // the same script, approved by the owner in Neon
      script("b", "mine"), // edited here since the move
      { ...script("c", "v1"), origin: "import" }, // edited by the owner in Neon
    ]);
    const request = { id: "r1", reference: "SR-A", name: "Ana", email: "a@b.c", lesson_id: "neon-a", lesson_title: "Exact a", lesson_level: "beginner", payment_method: "paypal", price_usd: 5, status: "paid", created_at: "2026-12-21T10:00:00+00:00", paid_at: "2026-12-22T10:00:00+00:00", sent_at: null };
    await copyOldDatabase(db, neonWith({
      assets: [old("a"), old("b"), old("c"), old("d"), old("e"), old("deleted")],
      lesson_transcripts: [oldScript("a", "v1", { sync_proven_version: "v1", sync_proof: "owner" }), oldScript("b", "v0"), oldScript("c", "v2"), oldScript("d", "v3"), oldScript("e", "v4"), oldScript("deleted", "v5")],
      script_requests: [request],
      templates: [{ id: "t1", name: "My day", is_default: true, is_override: false, created_at: null, updated_at: null }, { id: "t2", name: "Auto day 350", is_default: false, is_override: true }],
      template_segments: [{ id: "s1", template_id: "t1", position: 0, kind: "lesson", asset_id: "neon-a", start_sec: 0, duration_sec: 700 }, { id: "s2", template_id: "t2", position: 0, kind: "lesson", asset_id: "neon-a", start_sec: 0, duration_sec: 700 }],
    }));
    const r = (await mergeOldDatabase(db, async (url) => !url.includes("deleted")))!;
    expect(r).toMatchObject({ detailsCorrected: 3, added: 1, keptOwnersChanges: 1, fileGone: ["Exact deleted"], transcriptsTaken: 3, approvalsTaken: 1, requestsAdded: 1, templatesAdded: 1 });
    const assets = new Map((await db.select().from(schema.assets)).map((x) => [x.id, x]));
    expect([...assets.keys()].sort()).toEqual(["a", "b", "c", "d", "neon-e"]);
    expect(assets.get("a")).toMatchObject({ title: "Exact a", days: 2, durationSec: 701, origin: null });
    expect(assets.get("b")!.title).toBe("Lesson b");
    const scripts = new Map((await db.select().from(schema.lessonTranscripts)).map((x) => [x.assetId, x]));
    expect(scripts.get("a")).toMatchObject({ version: "v1", syncProvenVersion: "v1", syncProof: "owner" });
    expect(scripts.get("b")!.version).toBe("mine");
    expect(scripts.get("c")!.version).toBe("v2");
    expect(scripts.get("neon-e")!.version).toBe("v4");
    expect((await db.select().from(schema.scriptRequests))[0]).toMatchObject({ reference: "SR-A", email: "a@b.c", lessonId: "a", status: "paid" });
    expect((await db.select().from(schema.templates)).map((t) => [t.name, t.isDefault])).toEqual([["My day", false]]);
    expect(await mergeOldDatabase(db, async () => true)).toBeNull();
  });
});

describe("THE FREE PLAN'S LIMITS", () => {
  it("counts the rows in Turso's answers, single and batched", () => {
    const one = { rows_read: 7, rows_written: 2, rows: [[{ type: "text", value: "rows_read" }]] };
    expect(rowsIn({ results: [{ type: "ok", response: { type: "execute", result: one } }, { type: "ok", response: { type: "batch", result: { step_results: [one, null, one] } } }] })).toEqual({ read: 21, written: 6 });
    expect(rowsIn(null)).toEqual({ read: 0, written: 0 });
  });

  it("adds up a month in the database and starts again with the next", async () => {
    const db = await empty();
    takeUsage();
    const dec = Date.UTC(2026, 11, 31, 23);
    for (const n of [100, 50]) {
      giveBack({ read: n, written: 1 });
      await flushUsage(db, dec);
    }
    expect(await loadUsage(db, dec)).toMatchObject({ month: "2026-12", rowsRead: 150, rowsWritten: 2 });
    expect((await loadUsage(db, dec)).bytes).toBeGreaterThan(0);
    expect(await loadUsage(db, dec + 2 * 3600_000)).toMatchObject({ month: "2027-01", rowsRead: 0 });
    expect(usageMonth(dec)).toBe("2026-12");
  });

  it("warns at half of any limit, long before the database stops", () => {
    const u = { month: "2026-12", rowsRead: 0, rowsWritten: 0, bytes: 0 };
    expect(usageState(u).level).toBe("ok");
    expect(usageState({ ...u, rowsRead: FREE_PLAN.rowsRead * 0.5 }).level).toBe("warn");
    expect(usageState({ ...u, rowsWritten: FREE_PLAN.rowsWritten * 0.8 }).level).toBe("alarm");
    expect(usageState({ ...u, bytes: FREE_PLAN.bytes * 0.6 }).level).toBe("warn");
    expect(usageState({ ...u, bytes: null }).parts).toHaveLength(2);
  });
});

describe("THE BACKUP RENEWED ON EVERY DEPLOY", () => {
  const library = backup as unknown as BackupLibrary;
  const ready = () => ({ ready: true, blockers: [] });
  const base = { old: library, assets: library.assets, bedId: library.bedId, changes: [{ dayIndex: 354, fromSec: 0, week: 1 as const, source: "start" as const }], autoDaily: true, epochUTCms: EPOCH };

  it("on Christmas Day the plan listeners follow stays exactly the same", () => {
    const made = refreshedBackup({ ...base, today: 358, readinessOf: ready, planned: new Map() });
    expect(createBackupStation(made, EPOCH)(358)!.segments).toEqual(createBackupStation(library, EPOCH)(358)!.segments);
    expect(made.weeks.map((w) => [w.dayIndex, w.week]).slice(0, 5)).toEqual([[354, 1], [361, 2], [368, 3], [375, 4], [382, 1]]);
  }, 60_000);

  it("later it goes on from the day the database had planned, and holds a week that isn't Ready", () => {
    const slots = createBackupStation(library, EPOCH)(362)!.segments.map((s) => ({ id: s.id, kind: s.kind, assetId: s.kind === "time" ? null : s.assetId, startSec: s.startSec, durationSec: s.durationSec }));
    const made = refreshedBackup({ ...base, changes: [...base.changes, { dayIndex: 361, fromSec: 0, week: 2, source: "auto" }], today: 362, readinessOf: (w) => ({ ready: w !== 4, blockers: w === 4 ? ["x"] : [] }), planned: new Map([[362, slots]]) });
    const day = createBackupStation(made, EPOCH)(362)!;
    expect(day.segments.filter((s) => s.kind === "lesson").map((s) => [s.startSec, s.assetId])).toEqual(slots.filter((s) => s.kind === "lesson").map((s) => [s.startSec, s.assetId]));
    expect(made.weeks.find((w) => w.dayIndex === 375)!.week).toBe(3);
    expect(made.heldDays).toEqual([]);
  }, 60_000);

  it("refuses an empty Library", () => {
    expect(() => refreshedBackup({ ...base, assets: library.assets.filter((a) => a.kind === "bed"), today: 362, readinessOf: ready, planned: new Map() })).toThrow("no lessons");
  });
});
