// One-off (owner's request, 24 Dec 2026): removes the 3 old Christmas Eve music beds, and nothing else.
// Refuses unless all 8 Christmas Eve songs are in the Library. Taken out of the deploy again after it has run.
import { neon } from "@neondatabase/serverless";
import { del } from "@vercel/blob";
import { drizzle } from "drizzle-orm/neon-http";
import { and, eq, inArray } from "drizzle-orm";
import * as schema from "../lib/db/schema.ts";
import { SPECIAL_SONGS, songOfTitle } from "../lib/specials.ts";

const OLD_BEDS = ["Bells-and-Peace", "Joyful-Morning", "Warm-Home"].map((n) => `Music-Bed-Christmas-ChristmasEve-Christmas-${n}`);
const log = (line: string) => console.log(`[old-beds] ${line}`);

async function main() {
  if (!process.env.DATABASE_URL) return log("DATABASE_URL is not set: nothing done.");
  const db = drizzle(neon(process.env.DATABASE_URL), { schema });
  const a = schema.assets;
  const music = await db.select({ id: a.id, title: a.title }).from(a).where(eq(a.kind, "music_bed"));
  const songs = new Set(music.flatMap((m) => (songOfTitle(m.title)?.special.id === "christmas-eve" ? [songOfTitle(m.title)!.title] : [])));
  if (songs.size !== SPECIAL_SONGS["christmas-eve"].length) return log(`only ${songs.size} of the Christmas Eve songs found: nothing removed.`);
  const before = await db.$count(a);
  const found = await db.select({ id: a.id, title: a.title, url: a.blobUrl }).from(a).where(and(eq(a.kind, "music_bed"), eq(a.isStationBed, false), inArray(a.title, OLD_BEDS)));
  if (found.length > OLD_BEDS.length) return log(`${found.length} files match, expected 3: nothing removed.`);
  for (const f of found) {
    await db.delete(a).where(eq(a.id, f.id));
    try {
      await del(f.url, { token: process.env.BLOB_READ_WRITE_TOKEN });
      log(`removed ${f.title} (Library and file)`);
    } catch (error) {
      log(`removed ${f.title} from the Library; its file stays in storage: ${error instanceof Error ? error.message : error}`);
    }
  }
  log(`${found.length} removed; Library items ${before} → ${await db.$count(a)}`);
}

main().catch((error: unknown) => console.error("[old-beds]", error instanceof Error ? error.message : error));
