// One-off (owner's yes, 24 Dec 2026): removes the 78 old songs of Weeks 1-3, by id, and nothing else. A week is skipped
// unless its 32 quotes are in place. Taken out of the deploy again after it has run.
import { neon } from "@neondatabase/serverless";
import { del } from "@vercel/blob";
import { drizzle } from "drizzle-orm/neon-http";
import { and, count, eq } from "drizzle-orm";
import * as schema from "../lib/db/schema.ts";
import { specialOfTitle } from "../lib/specials.ts";

const OLD: [id: string, week: number, title: string][] = [
  ["a5165043-4284-49e0-ae5b-19cb2900b31e", 1, "Music-Bed-Golden-Hour-Piano"],
  ["893f232d-c7e2-4c95-a1d7-d8b804d32e3f", 1, "Music-Bed-Riverside-Lights"],
  ["08c78778-3ccb-4a9e-a383-727d50237923", 1, "Music-Bed-Sunday-Breeze"],
  ["5cf942cc-c45e-4de8-86fc-f370dd981a19", 1, "Music-Bed-Sunday-Evening-Rest"],
  ["af0821cd-90ea-4492-9bf2-8bb241cb1400", 1, "Music-Bed-Sunday-Family-Afternoon"],
  ["2c96b5bc-b6d6-4599-b026-4dc64e885113", 1, "Music-Bed-Sunday-Sunrise"],
  ["1ca4446b-f84c-4a1a-b5fb-c036e0f7ad0c", 1, "Music-Bed-Week1-Friday-TopUp-Viral-Friday-Golden-Hour"],
  ["0224bfb1-addd-45a5-b4ee-011d4d29a0f4", 1, "Music-Bed-Week1-Friday-TopUp-Viral-Friday-Porch-Breeze"],
  ["74b8b932-f594-4420-a0b9-1c355fc0240d", 1, "Music-Bed-Week1-Friday-TopUp-Viral-Friday-Street-Fair"],
  ["ead6ba91-5126-4cd4-baf6-884050dae895", 1, "Music-Bed-Week1-Topup-Monday-Viral-Monday-Topup-City-Commute"],
  ["7f5b917b-086b-48cc-8a2f-d85b97e1365d", 1, "Music-Bed-Week1-Topup-Monday-Viral-Monday-Topup-Evening-Wind-Down"],
  ["6e82371f-3a75-438d-9c17-265a4fa6c4be", 1, "Music-Bed-Week1-Topup-Monday-Viral-Monday-Topup-Fresh-Start"],
  ["4ff87fc2-05ec-442c-8681-712853b48c4a", 1, "Music-Bed-Week1-Tuesday-TopUp-Evening-Calm"],
  ["9195cc9d-2bdc-4efe-8a83-8e8335e107c0", 1, "Music-Bed-Week1-Tuesday-TopUp-Street-Groove"],
  ["ab145290-a132-4a83-98de-362e26b9b2f3", 1, "Music-Bed-Week1-Tuesday-TopUp-Sunrise"],
  ["7b1668b4-2b21-4205-a738-b0494f6af6b7", 2, "Music-Bed-Friday-Viral-Friday-Feeling"],
  ["09a35385-ddc6-45ab-bd53-5b5d193c94bf", 2, "Music-Bed-Friday-Viral-Golden-Friday-Evening"],
  ["0a6dba3f-ed6c-49a8-9240-46c3ffca362b", 2, "Music-Bed-Friday-Viral-Weekend-City-Lights"],
  ["8d7eb003-cd4a-468f-8b14-721c9436c801", 2, "Music-Bed-Monday-Viral-City-Lights"],
  ["7a897c3a-0263-4d58-9cad-0eb9c174e7ca", 2, "Music-Bed-Monday-Viral-Evening-Calm"],
  ["115cc007-eef1-4614-a738-dbc835e50276", 2, "Music-Bed-Monday-Viral-Morning-Hope"],
  ["432928d7-2250-471e-9ba8-2b5f58ff756c", 2, "Music-Bed-Saturday-Viral-Golden-Saturday-Evening"],
  ["22ce1cfc-e2e9-457a-bac9-73470fc58adc", 2, "Music-Bed-Saturday-Viral-Saturday-Morning-Light"],
  ["fbdb9f50-b8c6-4b04-bb28-d6df15e610bf", 2, "Music-Bed-Saturday-Viral-Weekend-City-Groove"],
  ["3017ecbd-bab1-4714-b2b6-76dcca9cd342", 2, "Music-Bed-Sunday-Viral-Golden-Sunday-Evening"],
  ["2a971cf1-9d36-4dab-9da0-db465bdda635", 2, "Music-Bed-Sunday-Viral-Sunday-City-Stroll"],
  ["84be9d27-364f-4a1c-a971-d33a92274c0b", 2, "Music-Bed-Sunday-Viral-Sunday-Morning-Calm"],
  ["7454afd0-21b8-4f5a-b2d5-602fa001f82f", 2, "Music-Bed-Thursday-Viral-City-Energy"],
  ["9c8d10d3-4ccc-4d44-b802-7dad2b5cc004", 2, "Music-Bed-Thursday-Viral-Morning-Hope-Thursday"],
  ["007b24f0-df75-4c18-a09b-30b272830e7d", 2, "Music-Bed-Thursday-Viral-Night-Stories"],
  ["0ef1f630-b29f-4f92-93a6-ceab6c89357c", 2, "Music-Bed-Tuesday-Viral-City-Pulse"],
  ["3c721b65-14da-49f9-89ae-1e388fd12234", 2, "Music-Bed-Tuesday-Viral-Starlight-Calm"],
  ["2861cfa8-5feb-4313-98a4-3155da970fe0", 2, "Music-Bed-Tuesday-Viral-Sunrise-Stories"],
  ["970547a7-e5a4-4ee2-92fa-216d241d88ca", 2, "Music-Bed-Wednesday-Viral-City-Rhythm"],
  ["c168dab4-f5d1-4167-9624-feccdbb46f98", 2, "Music-Bed-Wednesday-Viral-Evening-Stories"],
  ["9e4cbdc9-87bd-4a54-9a66-bf3e56094563", 2, "Music-Bed-Wednesday-Viral-Midweek-Hope"],
  ["68482540-7c09-4f07-adc3-dad055700e3b", 2, "Music-Bed-Week2-Friday-TopUp-Viral-Friday-City-Commute"],
  ["1b1eb0b3-4b9e-4d33-967f-45c2220d89ec", 2, "Music-Bed-Week2-Friday-TopUp-Viral-Friday-Evening-Wind-Down"],
  ["3ad68873-016b-4bc6-81b9-efc4fcd39309", 2, "Music-Bed-Week2-Friday-TopUp-Viral-Friday-Fresh-Start"],
  ["993a98d5-dcb0-4677-8ff8-c913d3ed796f", 2, "Music-Bed-Week2-Thursday-Topup-Viral-Thursday-City-Commute"],
  ["8f6ed821-ecaf-48fb-ba29-be8da241fe33", 2, "Music-Bed-Week2-Thursday-Topup-Viral-Thursday-Evening-Wind-Down"],
  ["284ff116-3c64-4f67-9f73-e6ef7d5b928c", 2, "Music-Bed-Week2-Thursday-Topup-Viral-Thursday-Fresh-Energy"],
  ["e7ef4385-05b5-44db-a928-d454b4a506f3", 2, "Music-Bed-Week2-TopUp-Wednesday-Viral-Wednesday-City-Commute"],
  ["219039b7-dabe-46a9-bc9b-2233ff99b43c", 2, "Music-Bed-Week2-TopUp-Wednesday-Viral-Wednesday-Evening-Wind-Down"],
  ["208492da-ecfe-45cf-95f3-c8714d468368", 2, "Music-Bed-Week2-TopUp-Wednesday-Viral-Wednesday-Fresh-Start"],
  ["20317a25-ea2c-4aba-9ef8-ba4e299da00d", 2, "Music-Bed-Week2-Topup-Monday-Viral-Monday-Topup-City-Commute"],
  ["34457a22-96b4-43cc-b0f1-66c64ddc64e5", 2, "Music-Bed-Week2-Topup-Monday-Viral-Monday-Topup-Evening-Wind-Down"],
  ["bfda242e-98ca-4d30-b6c1-168b8d9be8e6", 2, "Music-Bed-Week2-Topup-Monday-Viral-Monday-Topup-Fresh-Start"],
  ["38cb4688-7660-4851-8ef7-f1e84c564f62", 2, "Music-Bed-Week2-Topup-Saturday-Viral-Saturday-City-Commute"],
  ["1739da5d-12e5-4c6a-8728-b92bb3678b6f", 2, "Music-Bed-Week2-Topup-Saturday-Viral-Saturday-Evening-Wind-Down"],
  ["69ed0327-2949-48d4-88eb-35f873023074", 2, "Music-Bed-Week2-Topup-Saturday-Viral-Saturday-Fresh-Start"],
  ["61e46fcf-d639-46f7-b081-1343682a3240", 2, "Music-Bed-Week2-Topup-Sunday-Viral-Sunday-City-Commute"],
  ["153b95d6-02aa-4d06-b44c-72a751a424a7", 2, "Music-Bed-Week2-Topup-Sunday-Viral-Sunday-Evening-Wind-Down"],
  ["be8731ce-e51a-425c-bbb4-ed206b747eb2", 2, "Music-Bed-Week2-Topup-Sunday-Viral-Sunday-Fresh-Start"],
  ["ecedc913-e759-4056-a3cd-5bdbf9c1daf8", 2, "Music-Bed-Week2-Tuesday-Topup-Viral-Tuesday-City-Rhythm"],
  ["1561b59e-5c5d-41df-9b9a-65b1d2ab1945", 2, "Music-Bed-Week2-Tuesday-Topup-Viral-Tuesday-Evening-Calm"],
  ["b2a6c7e4-d927-48ef-be4d-878570f7c135", 2, "Music-Bed-Week2-Tuesday-Topup-Viral-Tuesday-Morning-Light"],
  ["a4c94d5f-a6e2-496b-9016-34036f08ae2b", 3, "Music-Bed-Week3-Friday-Viral-Friday-City-Celebration"],
  ["29ec236b-b00d-49c6-b2d7-cb8f1cc2f806", 3, "Music-Bed-Week3-Friday-Viral-Friday-Evening-Breeze"],
  ["976bb839-ff2b-4aa2-bf5d-d943742d90ec", 3, "Music-Bed-Week3-Friday-Viral-Friday-Weekend-Lights"],
  ["e1104dd8-d2e1-4e44-b08b-3cd73d42d273", 3, "Music-Bed-Week3-Monday-Viral-Monday-City-Commute"],
  ["98a2494a-4c73-4fa3-b788-d7baeb5c9f39", 3, "Music-Bed-Week3-Monday-Viral-Monday-Evening-Wind-Down"],
  ["885904ef-6ce3-4935-bdc1-24e781cc1f4b", 3, "Music-Bed-Week3-Monday-Viral-Monday-Fresh-Start"],
  ["c06a327a-bbc4-46a8-9ec2-337cdd429759", 3, "Music-Bed-Week3-Saturday-Viral-Saturday-City-Stroll"],
  ["e626bbc3-f54a-4ada-a28c-08a8c18946d6", 3, "Music-Bed-Week3-Saturday-Viral-Saturday-Morning-Market"],
  ["61c8e0e8-b309-4db1-88e7-ecabf27b7844", 3, "Music-Bed-Week3-Saturday-Viral-Saturday-Sunset-Breeze"],
  ["fe97318c-4e32-46bd-89cd-10d1b0fd63ba", 3, "Music-Bed-Week3-Sunday-Viral-Sunday-City-Stroll"],
  ["268c2122-ff10-44d2-9ca9-2cd23a460c19", 3, "Music-Bed-Week3-Sunday-Viral-Sunday-Golden-Evening"],
  ["5c38abf8-0971-468b-a33c-f28368a89361", 3, "Music-Bed-Week3-Sunday-Viral-Sunday-Morning-Calm"],
  ["5dc424b4-1217-46ec-b3ee-254bfd456d1e", 3, "Music-Bed-Week3-Thursday-Viral-Thursday-City-Drive"],
  ["017c1a12-c70f-464a-b8ee-076a77a73fd9", 3, "Music-Bed-Week3-Thursday-Viral-Thursday-Evening-Lights"],
  ["5e3cb420-4ffc-4f7d-8eba-b22fcf69c4e8", 3, "Music-Bed-Week3-Thursday-Viral-Thursday-Momentum"],
  ["07acca7a-46d9-400a-9f11-1a842d0b4e47", 3, "Music-Bed-Week3-Tuesday-Viral-Tuesday-City-Groove"],
  ["e9f86599-e44f-4094-b462-0d17d9835b7f", 3, "Music-Bed-Week3-Tuesday-Viral-Tuesday-Evening-Glow"],
  ["f6a0a0ec-7848-4888-af45-81cc84f81885", 3, "Music-Bed-Week3-Tuesday-Viral-Tuesday-Momentum"],
  ["2abca047-2c8b-469f-890c-566d996e7c9b", 3, "Music-Bed-Week3-Wednesday-Viral-Wednesday-City-Rhythm"],
  ["f1392d13-66c4-4dfc-b56a-81b77aa03ce5", 3, "Music-Bed-Week3-Wednesday-Viral-Wednesday-Climb"],
  ["588293b4-2b9b-44e2-b392-5395bc39c699", 3, "Music-Bed-Week3-Wednesday-Viral-Wednesday-Evening-Calm"],
];
const log = (line: string) => console.log(`[old-songs] ${line}`);

async function main() {
  if (!process.env.DATABASE_URL) return log("DATABASE_URL is not set: nothing done.");
  const db = drizzle(neon(process.env.DATABASE_URL), { schema });
  const a = schema.assets;
  const kinds = async () => (await db.select({ kind: a.kind, n: count() }).from(a).groupBy(a.kind)).map((k) => `${k.kind} ${k.n}`).sort().join(", ");
  log(`before: ${await kinds()}; transcripts ${await db.$count(schema.lessonTranscripts)}`);
  for (const week of [1, 2, 3]) {
    const quotes = await db.$count(a, and(eq(a.kind, "quote"), eq(a.week, week), eq(a.days, 127)));
    if (quotes !== 32) {
      log(`Week ${week}: ${quotes} quotes, expected 32: nothing removed.`);
      continue;
    }
    const songs = await db.select({ id: a.id, title: a.title, url: a.blobUrl }).from(a).where(and(eq(a.kind, "music_bed"), eq(a.isStationBed, false), eq(a.week, week)));
    let removed = 0, filesLeft = 0;
    for (const [id, w, title] of OLD) {
      const f = songs.find((s) => s.id === id && s.title === title && w === week && specialOfTitle(s.title) === null);
      if (!f) continue;
      await db.delete(a).where(eq(a.id, f.id));
      removed++;
      try {
        await del(f.url, { token: process.env.BLOB_READ_WRITE_TOKEN });
      } catch (error) {
        filesLeft++;
        log(`${title}: its file stays in storage: ${error instanceof Error ? error.message : error}`);
      }
    }
    log(`Week ${week}: ${removed} of ${OLD.filter((o) => o[1] === week).length} removed, ${filesLeft} files left in storage`);
  }
  log(`after: ${await kinds()}; transcripts ${await db.$count(schema.lessonTranscripts)}`);
}

main().catch((error: unknown) => console.error("[old-songs]", error instanceof Error ? error.message : error));
