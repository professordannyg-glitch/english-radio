// Runs on every Vercel build, before `next build`: applies database migrations, then seeds
// (admin user from env, silent station bed, "Demo day"), and imports lesson scripts. All safe to repeat.
// Locally it does nothing unless DATABASE_URL is set.
import { list } from "@vercel/blob";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { migrate } from "drizzle-orm/neon-http/migrator";
import { spawnSync } from "node:child_process";

/** The audio files in storage, for the backup library (only while the database can't tell). */
async function listStorage() {
  try {
    let cursor: string | undefined;
    do {
      const page = await list({ limit: 1000, cursor });
      for (let i = 0; i < page.blobs.length; i += 20) console.log(`[storage] ${page.blobs.slice(i, i + 20).map((b) => `${b.pathname}*${b.size}*${b.uploadedAt.getTime()}`).join("|")}`);
      cursor = page.cursor;
    } while (cursor);
  } catch (error) {
    console.log("[storage] could not list:", error instanceof Error ? error.message : error);
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.log("[deploy-setup] DATABASE_URL is not set: skipping migrations and seed.");
    return;
  }
  try {
    await migrate(drizzle(neon(url)), { migrationsFolder: "drizzle" });
  } catch (error) {
    // Neon's free plan refuses everything (HTTP 402) once its monthly limit is used up. The station then plays from its
    // backup (CLAUDE.md §25), so the deploy goes on; any other failure still stops it.
    const why = [error, (error as { cause?: unknown })?.cause].map(String).join(" ");
    if (!why.includes("HTTP status 402")) throw error;
    console.log("[deploy-setup] ⚠ the database is over its limit: no migrations, seed or transcript import. The station plays from its backup.");
    await listStorage();
    return;
  }
  console.log("[deploy-setup] ✓ database migrations applied");

  // Lesson scripts from data/transcripts (§18.11). Never blocks a deploy: a failure only leaves those transcripts out.
  const scripts = spawnSync(process.execPath, ["scripts/import-transcripts.ts"], { stdio: "inherit" });
  if (scripts.status !== 0) console.log("[deploy-setup] transcript import failed (see above); the station deploys without them.");

  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD_HASH) {
    console.log("[deploy-setup] ADMIN_EMAIL or ADMIN_PASSWORD_HASH is missing: skipping seed (run `pnpm setup-secrets`).");
    return;
  }
  const seed = spawnSync(process.execPath, ["scripts/seed.ts"], { stdio: "inherit" });
  if (seed.status !== 0) throw new Error("Seeding failed (see above).");
}

main().catch((error: unknown) => {
  console.error("[deploy-setup]", error instanceof Error ? error.message : error);
  process.exit(1);
});
