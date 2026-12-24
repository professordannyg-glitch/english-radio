// Runs on every Vercel build, before `next build`: applies database migrations, then seeds
// (admin user from env, silent station bed, "Demo day"), and imports lesson scripts. All safe to repeat.
// Locally it does nothing unless DATABASE_URL is set.
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { migrate } from "drizzle-orm/neon-http/migrator";
import { spawnSync } from "node:child_process";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.log("[deploy-setup] DATABASE_URL is not set: skipping migrations and seed.");
    return;
  }
  await migrate(drizzle(neon(url)), { migrationsFolder: "drizzle" });
  console.log("[deploy-setup] ✓ database migrations applied");

  // Lesson scripts from data/transcripts (§18.11). Never blocks a deploy: a failure only leaves those transcripts out.
  const scripts = spawnSync(process.execPath, ["scripts/import-transcripts.ts"], { stdio: "inherit" });
  if (scripts.status !== 0) console.log("[deploy-setup] transcript import failed (see above); the station deploys without them.");

  spawnSync(process.execPath, ["scripts/remove-old-week-songs.ts"], { stdio: "inherit" }); // one-off, 24 Dec 2026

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
