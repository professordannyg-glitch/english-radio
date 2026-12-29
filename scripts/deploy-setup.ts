// Runs on every Vercel build, before `next build`: applies the Turso database's migrations, finishes the move from Neon
// (CLAUDE.md §26), imports lesson scripts, seeds (admin user from env, station bed) and renews the station's backup.
// All safe to repeat. Nothing here can take the station off air: without a database it plays from its backup (§25).
import { spawnSync } from "node:child_process";
import { migrate } from "drizzle-orm/libsql/migrator";
import { openDatabase } from "../lib/db/client.ts";

const run = (script: string) => spawnSync(process.execPath, [`scripts/${script}`], { stdio: "inherit" }).status === 0;
const log = (line: string) => console.log(`[deploy-setup] ${line}`);

async function main() {
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) {
    log("⚠ Turso is not connected yet (TURSO_DATABASE_URL is missing): the station plays from its backup.");
    return;
  }
  try {
    await migrate(openDatabase(url, process.env.TURSO_AUTH_TOKEN).db, { migrationsFolder: "drizzle-turso" });
  } catch (error) {
    log(`⚠ the database could not be prepared, so nothing was changed in it; the station plays from its backup: ${error instanceof Error ? error.message : error}`);
    return;
  }
  log("✓ database migrations applied");
  if (!run("move-to-turso.ts")) log("⚠ the move to Turso isn't finished (see above); the next deploy goes on with it.");
  // Lesson scripts from data/transcripts (§18.11): a failure only leaves those transcripts out.
  if (!run("import-transcripts.ts")) log("transcript import failed (see above); the station deploys without them.");
  // Teacher names recorded before every turn (§29): a failure only leaves the lesson's present audio on air.
  if (!run("remove-spoken-names.ts")) log("some spoken names could not be removed (see above); those lessons keep their audio.");
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD_HASH) log("ADMIN_EMAIL or ADMIN_PASSWORD_HASH is missing: skipping seed (run `pnpm setup-secrets`).");
  else if (!run("seed.ts")) throw new Error("Seeding failed (see above).");
  if (!run("refresh-backup.ts")) log("the backup of the station stays as it is in the repository.");
}

main().catch((error: unknown) => {
  console.error("[deploy-setup]", error instanceof Error ? error.message : error);
  process.exit(1);
});
