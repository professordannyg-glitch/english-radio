// Puts the station's Library into the empty Turso database (CLAUDE.md §26): every audio file in storage, from
// data/rebuild/library.json (made on 25 Dec 2026 while the old Neon database was closed). It runs once, only adds, and
// never touches audio. Plain Node loads this too: relative ".ts" imports only.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import * as schema from "./db/schema.ts";
import { importTranscripts, readImportFiles, type ImportSummary } from "./transcript-store.ts";

export interface RebuildAsset {
  id: string;
  kind: schema.AssetKind;
  title: string;
  artist: string | null;
  level: schema.AssetLevel | null;
  days: number;
  week: number | null;
  durationSec: number;
  weight: number;
  path: string;
  size: number;
  at: number;
  /** A lesson whose uploaded file was compared with the checked one, byte for byte, on 24 December. */
  proven?: true;
  bed?: true;
}
export interface RebuildFile {
  host: string;
  files: number;
  assets: RebuildAsset[];
}

export const REBUILD_STEP = "library-rebuilt";
const ROWS_AT_ONCE = 200;

export function readRebuildFile(): RebuildFile {
  return JSON.parse(readFileSync(join(process.cwd(), "data/rebuild/library.json"), "utf8")) as RebuildFile;
}

export interface LibraryCounts {
  /** "week 2 lesson" → how many. */
  assets: Record<string, number>;
  total: number;
  transcripts: number;
  provenTranscripts: number;
  requests: number;
}

/** What the database holds, counted in the database. */
export async function countLibrary(db: Db): Promise<LibraryCounts> {
  const { assets: a, lessonTranscripts: t, scriptRequests: r } = schema;
  const n = sql<number>`count(*)`;
  const [kinds, scripts, proven, requests] = await Promise.all([
    db.select({ kind: a.kind, week: a.week, n }).from(a).groupBy(a.kind, a.week),
    db.select({ n }).from(t),
    db.select({ n }).from(t).where(eq(t.syncProvenVersion, t.version)),
    db.select({ n }).from(r),
  ]);
  return {
    assets: Object.fromEntries(kinds.map((k) => [`${k.week === null ? "no week" : `week ${k.week}`} ${k.kind}`, k.n] as const).sort(([x], [y]) => x.localeCompare(y))),
    total: kinds.reduce((s, k) => s + k.n, 0),
    transcripts: scripts[0]?.n ?? 0,
    provenTranscripts: proven[0]?.n ?? 0,
    requests: requests[0]?.n ?? 0,
  };
}

export function countRebuildFile(file: RebuildFile): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of file.assets) {
    const k = `${x.week === null ? "no week" : `week ${x.week}`} ${x.kind}`;
    out[k] = (out[k] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(out).sort(([x], [y]) => x.localeCompare(y)));
}

export async function stepDone(db: Db, step: string): Promise<boolean> {
  return (await db.select({ step: schema.migrationLog.step }).from(schema.migrationLog).where(eq(schema.migrationLog.step, step)).limit(1)).length > 0;
}

/** Fills the Library once. Stopped half way, the next run adds what is missing. Null when it was done before. */
export async function rebuildLibrary(
  db: Db,
  log: (line: string) => void = () => {},
  file: RebuildFile = readRebuildFile(),
  scripts = readImportFiles(),
): Promise<{ before: Record<string, number>; after: LibraryCounts; transcripts: ImportSummary } | null> {
  if (await stepDone(db, REBUILD_STEP)) return null;
  await db.insert(schema.stationSettings).values({ id: 1, autoDaily: true }).onConflictDoNothing();
  // Week 1 began on station day 354 (Mon 21 Dec 2026, §19); every Monday after it is decided by the Ready rule.
  await db.insert(schema.stationWeeks).values({ dayIndex: 354, fromSec: 0, week: 1, source: "start", reason: null }).onConflictDoNothing();
  for (let i = 0; i < file.assets.length; i += ROWS_AT_ONCE) {
    await db
      .insert(schema.assets)
      .values(
        file.assets.slice(i, i + ROWS_AT_ONCE).map((x) => ({
          id: x.id, kind: x.kind, title: x.title, artist: x.artist, level: x.level, days: x.days, week: x.week,
          durationSec: x.durationSec, weight: x.weight, blobUrl: file.host + x.path, blobPathname: x.path,
          mimeType: x.path.endsWith(".wav") ? "audio/wav" : "audio/mpeg", sizeBytes: x.size,
          isStationBed: x.bed === true, origin: "rebuilt" as const, createdAt: new Date(x.at),
        })),
      )
      .onConflictDoNothing();
  }
  const transcripts = await importTranscripts(db, scripts, { log, alreadyProven: new Set(file.assets.filter((x) => x.proven).map((x) => x.id)) });
  const before = countRebuildFile(file);
  const after = await countLibrary(db);
  const wrong = Object.entries(before).filter(([k, n]) => (after.assets[k] ?? 0) !== n);
  if (wrong.length) throw new Error(`the counts differ: ${wrong.map(([k, n]) => `${k} should be ${n}, is ${after.assets[k] ?? 0}`).join("; ")}`);
  await db.insert(schema.migrationLog).values({ step: REBUILD_STEP, report: { files: file.files, before, after } }).onConflictDoNothing();
  return { before, after, transcripts };
}
