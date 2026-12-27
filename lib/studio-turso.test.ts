// The Studio's own actions on a real Turso-style database: what the owner clicks, from the upload to the approval (§26).
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/auth", () => ({ requireAdmin: async () => ({ user: {} }) }));
const deleted: string[] = [];
vi.mock("@/lib/blob", () => ({
  getOwnBlob: async (url: string) => ({ url, pathname: new URL(url).pathname.slice(1), contentType: "audio/mpeg", size: 4_000_000 }),
  probeAudio: async () => ({ durationSec: 720, title: undefined, artist: undefined, channels: 1, bitrate: 48_000 }),
  deleteBlob: async (url: string) => void deleted.push(url),
}));

import { createScriptRequest } from "@/app/(listener)/actions";
import { clearDay, deleteAsset, finishUploads, registerUpload, removeFromDay, updateAsset } from "@/app/studio/library/actions";
import { changeRequestStatus } from "@/app/studio/requests/actions";
import { saveTemplate } from "@/app/studio/timeline/actions";
import { deleteTranscript, saveTranscript } from "@/app/studio/transcripts/actions";
import { approveSync, finishImport, knownPortuguese, saveImportedLesson, setLineStart } from "@/app/studio/transcripts/import-actions";
import { openDatabase, type Db } from "./db/client";
import { useDatabase } from "./db/index";
import * as schema from "./db/schema";
import { memoryKey } from "./script-translate";

process.env.STATION_EPOCH_UTC_MS = String(Date.UTC(2026, 0, 1, 3));
const url = (kind: string, name: string) => `https://store.example/audio/${kind}/${name}`;
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
let db: Db;
const find = async (title: string) => (await db.select().from(schema.assets).where(eq(schema.assets.title, title)))[0];
const scriptOf = async (id: string) => (await db.select().from(schema.lessonTranscripts).where(eq(schema.lessonTranscripts.assetId, id)))[0]!;

beforeAll(async () => {
  db = openDatabase(`file:${join(mkdtempSync(join(tmpdir(), "studio-")), "t.db")}`).db;
  await migrate(db, { migrationsFolder: "drizzle-turso" });
  useDatabase(db);
  await db.insert(schema.assets).values({ kind: "bed", title: "Station bed (silence)", durationSec: 60, weight: 0, blobUrl: "https://store.example/station/silent-bed.wav", blobPathname: "station/silent-bed.wav", mimeType: "audio/wav", sizeBytes: 1, isStationBed: true });
  await db.insert(schema.stationWeeks).values({ dayIndex: 354, week: 1, source: "start" });
});

describe("THE OWNER'S STUDIO ON TURSO", () => {
  it("uploads a Lesson, a Station ID, a Phrase of the Hour and a Quote with week, day and level", async () => {
    const add = (kind: string, name: string, level = "") => registerUpload({ url: url(kind, `${name}-x.mp3`), kind, level, days: 1, week: 4, fileName: `${name}.mp3` });
    expect(await add("lesson", "Beginner-My-Test-Lesson", "beginner")).toEqual({ ok: true, message: "Added" });
    expect((await add("station_id", "Station-ID-My-Test")).ok).toBe(true);
    expect((await add("phrase", "Phrase-My-Test")).ok).toBe(true);
    expect((await add("quote", "Quote-Advanced-My-Test")).ok).toBe(true);
    expect(await find("Beginner-My-Test-Lesson")).toMatchObject({ kind: "lesson", level: "beginner", days: 1, week: 4, durationSec: 720, origin: null });
    await finishUploads();
    expect((await db.select().from(schema.assets)).filter((a) => a.kind === "quote")[0]).toMatchObject({ level: "advanced", week: 4 });
  }, 60_000);

  it("refuses the same title twice on a day, a wrong level and a missing level", async () => {
    const again = await registerUpload({ url: url("lesson", "again.mp3"), kind: "lesson", level: "beginner", days: 1, week: 4, fileName: "Beginner-My-Test-Lesson.mp3" });
    expect(again).toMatchObject({ ok: false, error: expect.stringContaining("already in Week 4") });
    expect(deleted).toEqual([url("lesson", "again.mp3")]);
    expect((await registerUpload({ url: url("lesson", "w.mp3"), kind: "lesson", level: "advanced", days: 1, week: 4, fileName: "Beginner-Other.mp3" })).ok).toBe(false);
    expect((await registerUpload({ url: url("lesson", "n.mp3"), kind: "lesson", level: "", days: 1, week: 4, fileName: "Other.mp3" })).ok).toBe(false);
  });

  it("attaches a prepared script by itself when its lesson is uploaded", async () => {
    const file = JSON.parse(readFileSync("data/transcripts/week-2-monday-beginner.json", "utf8")) as { lessons: { audio: string; audioDurationSec: number; lines: unknown[] }[] };
    const lesson = file.lessons[0]!;
    const r = await registerUpload({ url: url("lesson", "prepared-x.mp3"), kind: "lesson", level: "beginner", days: 1, week: 2, fileName: lesson.audio });
    expect(r).toMatchObject({ ok: true, message: expect.stringContaining("with its transcript") });
    const a = (await find(lesson.audio.replace(/\.mp3$/, "")))!;
    expect((await scriptOf(a.id)).lines).toHaveLength(lesson.lines.length);
    expect(await scriptOf(a.id)).toMatchObject({ origin: "import", hasPortuguese: true });
  }, 60_000);

  it("imports a PDF's lesson, moves a line, approves the sync, and reuses its Portuguese", async () => {
    const a = (await find("Beginner-My-Test-Lesson"))!;
    const line = (en: string, pt: string, startSec: number, why: string[] = []) => ({ speaker: "Professor Denny", en, pt, pause: null, startSec, why, options: [startSec + 0.4] });
    const input = { assetId: a.id, url: a.blobUrl, week: 4, source: "test.pdf", title: "My Test Lesson", replace: false, lines: [line("Good morning, friends!", "Bom dia, amigos!", 1), line("Let's begin.", "Vamos começar.", 5, ["two voices"])] };
    expect(await saveImportedLesson(input)).toEqual({ ok: true, saved: true });
    expect(await saveImportedLesson(input)).toEqual({ ok: true, saved: false });
    await finishImport();
    let s = await scriptOf(a.id);
    expect(s.doubts).toEqual([{ line: 1, why: "two voices", options: [5.4] }]);
    expect(s.syncProvenVersion).toBeNull();
    expect((await setLineStart({ assetId: a.id, version: s.version, line: 1, startSec: 5.4 })).ok).toBe(true);
    s = await scriptOf(a.id);
    expect(s.lines[1]!.startSec).toBe(5.4);
    expect((await approveSync({ assetId: a.id, version: s.version, moveSec: 0 })).ok).toBe(true);
    s = await scriptOf(a.id);
    expect(s).toMatchObject({ syncProvenVersion: s.version, syncProof: "owner", doubts: [], origin: null });
    expect(await knownPortuguese([memoryKey("Let's begin.")])).toEqual({ [memoryKey("Let's begin.")]: "Vamos começar." });
  }, 60_000);

  it("saves and removes a script typed by hand", async () => {
    const a = (await find("Beginner-My-Test-Lesson"))!;
    expect((await saveTranscript(a.id, "[0:01] Denny: Hello! | Olá!\n[0:03] Denny: Bye! | Tchau!")).ok).toBe(true);
    expect((await scriptOf(a.id)).lines).toHaveLength(2);
    expect((await deleteTranscript(a.id)).ok).toBe(true);
    expect(await scriptOf(a.id)).toBeUndefined();
  });

  it("changes days, takes a day off, and deletes only what was asked", async () => {
    const a = (await find("Beginner-My-Test-Lesson"))!;
    expect((await updateAsset(null, form({ id: a.id, title: "Beginner-Renamed", artist: "", kind: "lesson", level: "beginner", week: "4", days: "3", weight: "1" }))).ok).toBe(true);
    expect(await find("Beginner-Renamed")).toMatchObject({ days: 3, week: 4 });
    await removeFromDay(null, form({ id: a.id, day: "mon" }));
    expect((await find("Beginner-Renamed"))!.days).toBe(2);
    expect(await clearDay(null, form({ day: "tue", week: "4" }))).toMatchObject({ ok: true, message: "Removed 1 lesson from Week 4 Tuesday" });
    const before = (await db.select().from(schema.assets)).length;
    expect((await deleteAsset(null, form({ id: a.id }))).ok).toBe(true);
    expect((await db.select().from(schema.assets)).length).toBe(before - 1);
  });

  it("saves a day template, replacing the old one completely", async () => {
    const bed = (await find("Station bed (silence)"))!;
    const slot = (id: string, startSec: number, durationSec: number) => ({ id, kind: "bed", assetId: bed.id, startSec, durationSec });
    const made = await saveTemplate({ templateId: null, name: "Mine", slots: [slot("a", 0, 60), slot("b", 60, 60)], makeDefault: true });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect((await saveTemplate({ templateId: made.templateId, name: "Mine", slots: [slot("a", 0, 60)], makeDefault: false })).ok).toBe(true);
    expect(await db.select().from(schema.templateSegments).where(eq(schema.templateSegments.templateId, made.templateId))).toHaveLength(1);
  });

  it("stores a listener's script request and the owner's steps with it", async () => {
    const lesson = (await db.select().from(schema.assets)).find((a) => a.kind === "lesson")!;
    const ask = () => createScriptRequest({ name: "Ana", email: "ana@example.com", lessonIds: lesson.id, offer: "one", paymentMethod: "pix", website: "" });
    expect(await ask()).toMatchObject({ ok: true, lessonTitles: [lesson.title], offer: "one" });
    const [r] = await db.select().from(schema.scriptRequests);
    expect(r).toMatchObject({ status: "pending_payment", priceUsd: 1.99 });
    expect(await changeRequestStatus(r!.id, "mark_paid")).toEqual({ ok: true });
    expect((await db.select().from(schema.scriptRequests))[0]).toMatchObject({ status: "paid", paidAt: expect.any(Date) });
    for (let i = 0; i < 5; i++) await ask();
    expect(await ask()).toMatchObject({ ok: false, error: expect.stringContaining("several requests") });
  });

  it("uses no words of the old database's language", () => {
    const files = ["app", "lib", "scripts"].flatMap((d) => (readdirSync(d, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\.ts$/.test(f)).map((f) => join(d, f)));
    for (const f of files) {
      if (/old-database\.ts$/.test(f)) continue; // speaks to Neon itself
      expect(readFileSync(f, "utf8"), f).not.toMatch(/::int|::text|jsonb_|\bilike\(|neon-http|pg-core|\bmd5\(\$/);
    }
  });
});
