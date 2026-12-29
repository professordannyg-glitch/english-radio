// During a deploy: lessons that say the teacher's name before every turn play a copy with those names silenced (CLAUDE.md §29).
// Only the audio address of the lesson changes: same id, title, length, week, day and transcript, so nothing is planned again.
// The owner's file is checked byte for byte first and is never changed or deleted. Safe to repeat.
import { put } from "@vercel/blob";
import { and, eq } from "drizzle-orm";
import { openDatabase } from "../lib/db/client.ts";
import { flushUsage } from "../lib/db-usage.ts";
import * as schema from "../lib/db/schema.ts";
import { CLEAN_PREFIX, cleanPathname, readSpokenNames, sha256, withoutSpokenNames } from "../lib/spoken-names.ts";

const YEAR_SEC = 31_536_000; // as for uploads: the address changes with the content
const log = (line: string) => console.log(`[spoken-names] ${line}`);
const key = (s: string) => s.toLowerCase().replace(/\.mp3$/, "").replace(/[^a-z0-9]+/g, " ").trim();

async function download(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function main() {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return log("no storage token: nothing changed.");
  const { db } = openDatabase(process.env.TURSO_DATABASE_URL!, process.env.TURSO_AUTH_TOKEN);
  const { assets: a } = schema;
  const lessons = await db.select({ id: a.id, title: a.title, url: a.blobUrl, path: a.blobPathname }).from(a).where(eq(a.kind, "lesson"));
  let cleaned = 0, already = 0, left = 0;
  for (const l of readSpokenNames()) {
    const mine = lessons.filter((x) => key(x.title) === key(l.audio));
    if (mine.length === 0) log(`  ? not in the Library: ${l.audio}`);
    for (const asset of mine) {
      if (asset.path.startsWith(CLEAN_PREFIX)) {
        already++;
        continue;
      }
      try {
        const clean = withoutSpokenNames(await download(asset.url), l);
        if (!clean) {
          left++;
          log(`  ! another recording, left alone: ${asset.title}`);
          continue;
        }
        const blob = await put(cleanPathname(l), Buffer.from(clean), { access: "public", token, contentType: "audio/mpeg", addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: YEAR_SEC });
        if (sha256(await download(blob.url)) !== l.cleanSha256) throw new Error("the stored copy is not the checked one");
        await db.update(a).set({ blobUrl: blob.url, blobPathname: blob.pathname }).where(and(eq(a.id, asset.id), eq(a.blobPathname, asset.path)));
        cleaned++;
        log(`  ✓ ${asset.title}: ${l.names.length} names silenced; original kept at ${asset.path}`);
      } catch (error) {
        left++;
        log(`  ✗ ${asset.title}: ${error instanceof Error ? error.message : error}; it keeps its present audio`);
      }
    }
  }
  log(`${cleaned} lessons cleaned now, ${already} already clean, ${left} left as they were`);
  await flushUsage(db);
}

main().catch((error: unknown) => {
  console.error("[spoken-names]", error instanceof Error ? error.message : error);
  process.exit(1);
});
