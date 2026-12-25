// The move from Neon to Turso (CLAUDE.md §26). Runs on every deploy and does each step only once: fills the empty
// Library from data/rebuild, then copies the old Neon database as soon as it answers, and adds what only Neon knew.
// Prints the counts before and after. Audio is never touched, Neon is only read, nothing is deleted.
import { neon } from "@neondatabase/serverless";
import { openDatabase } from "../lib/db/client.ts";
import { flushUsage } from "../lib/db-usage.ts";
import { COPY_STEP, MERGE_STEP, copyOldDatabase, mergeOldDatabase, type OldQuery } from "../lib/old-database.ts";
import { countLibrary, rebuildLibrary, stepDone } from "../lib/rebuild-library.ts";

const log = (line: string) => console.log(`[move] ${line}`);
const list = (o: Record<string, number>) => Object.entries(o).map(([k, n]) => `${k}: ${n}`).join(", ");

async function main() {
  const { db } = openDatabase(process.env.TURSO_DATABASE_URL!, process.env.TURSO_AUTH_TOKEN);
  const made = await rebuildLibrary(db);
  if (made) {
    log(`Library filled. Files in storage: ${list(made.before)}`);
    log(`Now in Turso: ${list(made.after.assets)}`);
    log(`${made.after.total} items, ${made.transcripts.saved} transcripts saved, ${made.transcripts.proven} proven, ${made.transcripts.unmatched} without their lesson yet, ${made.transcripts.ambiguous} ambiguous, ${made.transcripts.failed} failed`);
  }
  const now = await countLibrary(db);
  log(`Turso holds ${now.total} items, ${now.transcripts} transcripts (${now.provenTranscripts} proven), ${now.requests} script requests`);

  const old = process.env.DATABASE_URL;
  if (old && !(await stepDone(db, MERGE_STEP))) {
    const sql = neon(old);
    const query: OldQuery = (text, params) => sql.query(text, params) as Promise<Record<string, unknown>[]>;
    let copied = await stepDone(db, COPY_STEP);
    if (!copied) {
      const r = await copyOldDatabase(db, query, 600_000);
      if (r.state === "closed") log("The old Neon database is still closed (HTTP 402). It is copied on a later deploy, or with the button in Studio → Database.");
      if (r.state === "partial") log(`${r.rows} rows of the old database copied; the rest follows on the next deploy or in the Studio.`);
      if (r.state === "done") log(`Old database copied completely: ${list(r.tables)}`);
      copied = r.state === "done";
    }
    const merged = copied ? await mergeOldDatabase(db, (url) => fetch(url, { method: "HEAD" }).then((r) => r.ok, () => false)) : null;
    if (merged) {
      const { before, after, fileGone, ...counts } = merged;
      log(`Added from the old database: ${list(counts)}; ${fileGone.length} items without a file stay only in the copy${fileGone.length ? `: ${fileGone.slice(0, 20).join(", ")}` : ""}`);
      log(`Before: ${list(before.assets)}, ${before.transcripts} transcripts, ${before.requests} requests`);
      log(`After: ${list(after.assets)}, ${after.transcripts} transcripts, ${after.requests} requests`);
    }
  }
  await flushUsage(db);
}

main().catch((error: unknown) => {
  console.error("[move]", error instanceof Error ? error.message : error);
  process.exit(1);
});
