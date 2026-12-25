import type { Metadata } from "next";
import { desc } from "drizzle-orm";
import { CopyOldDatabase } from "@/components/studio/copy-old-database";
import { getDb, schema } from "@/lib/db";
import { flushUsage, loadUsage, usageState } from "@/lib/db-usage";
import { COPY_STEP, MERGE_STEP } from "@/lib/old-database";
import { countLibrary } from "@/lib/rebuild-library";
import { cn } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Copying the old database goes in stretches of 40 seconds; adding it to the Library takes a minute or two. */
export const maxDuration = 300;
export const metadata: Metadata = { title: "Database" };

const LABELS: Record<string, string> = { lesson: "Lessons", station_id: "Station IDs", phrase: "Phrases of the Hour", quote: "Quotes", music_bed: "Songs (never air)", bed: "Station silence", promo: "Old ads" };
const number = (n: number) => n.toLocaleString("en-US");
const amount = (label: string, n: number) => (label === "Space" ? (n < 1024 ** 3 ? `${Math.round(n / 1024 ** 2)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`) : number(n));

export default async function DatabasePage() {
  const db = getDb();
  await flushUsage(db);
  const [counts, usage, steps] = await Promise.all([countLibrary(db), loadUsage(db), db.select({ step: schema.migrationLog.step }).from(schema.migrationLog).orderBy(desc(schema.migrationLog.doneAt))]);
  const done = new Set(steps.map((s) => s.step));
  const state = usageState(usage);
  const rows = ["week 1", "week 2", "week 3", "week 4", "no week"];
  const kinds = ["lesson", "station_id", "phrase", "quote", "music_bed"];
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Database</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        What the station has stored, and how much of the free plan is used. Listeners play from saved copies, so the radio goes on even if the database stops.
      </p>

      <section aria-label="Free plan" className="mt-8 rounded-xl border border-border bg-surface p-4 sm:p-6">
        <h2 className="font-medium">Free plan, {usage.month}</h2>
        <ul className="mt-4 grid gap-4">
          {state.parts.map((p) => (
            <li key={p.label}>
              <p className="flex flex-wrap justify-between gap-x-4 text-sm">
                <span>{p.label}</span>
                <span className="text-muted-foreground">
                  {amount(p.label, p.used)} of {amount(p.label, p.limit)} ({p.share > 0 && p.share < 0.01 ? "less than 1" : Math.round(p.share * 100)}%)
                </span>
              </p>
              <div aria-hidden className="mt-1.5 h-2 overflow-hidden rounded-full bg-border">
                <div className={cn("h-full rounded-full", p.share >= 0.75 ? "bg-destructive" : p.share >= 0.5 ? "bg-amber" : "bg-cyan")} style={{ width: `${Math.min(100, Math.max(1, p.share * 100))}%` }} />
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-muted-foreground">Counted by the station itself. The exact numbers are on the Turso website, under Usage. Every Studio page warns you at 50%.</p>
      </section>

      <section aria-label="What is stored" className="mt-6 rounded-xl border border-border bg-surface p-4 sm:p-6">
        <h2 className="font-medium">What is stored</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-2 pr-4 font-medium">Week</th>
                {kinds.map((k) => (
                  <th key={k} scope="col" className="py-2 pr-4 font-medium">{LABELS[k]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w} className="border-t border-border">
                  <th scope="row" className="py-2 pr-4 font-medium">{w === "no week" ? "No week" : w.replace("week", "Week")}</th>
                  {kinds.map((k) => (
                    <td key={k} className="py-2 pr-4">{number(counts.assets[`${w} ${k}`] ?? 0)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-sm text-muted-foreground">
          {number(counts.transcripts)} transcripts, {number(counts.provenTranscripts)} of them with approved sync. {number(counts.requests)} script requests. Week 1 includes the 120 Christmas lessons.
        </p>
      </section>

      <section aria-label="Old database" className="mt-6 rounded-xl border border-border bg-surface p-4 sm:p-6">
        <h2 className="font-medium">The old database (Neon)</h2>
        {done.has(MERGE_STEP) ? (
          <p className="mt-2 text-sm text-muted-foreground">Copied completely. A full copy is kept here, and nothing depends on Neon any more.</p>
        ) : (
          <>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              {done.has(COPY_STEP) ? "It is copied. One step is left: adding what only it knew." : "It is locked until its month starts again. It still holds the older script requests. When it opens, this button copies everything and deletes nothing."}
            </p>
            <CopyOldDatabase />
          </>
        )}
      </section>
    </>
  );
}
