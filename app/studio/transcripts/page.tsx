import type { Metadata } from "next";
import Link from "next/link";
import { ScrollText } from "lucide-react";
import { asc, eq } from "drizzle-orm";
import { EmptyState } from "@/components/empty-state";
import { TranscriptEditor } from "@/components/studio/transcript-editor";
import { getDb, schema } from "@/lib/db";
import { LEVEL_STYLE } from "@/lib/level-style";
import { LEVELS, LEVEL_LABELS, formatDuration, type Level } from "@/lib/scheduler";
import { cn } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Transcripts" };

export default async function TranscriptsPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  const db = getDb();
  const { assets, lessonTranscripts: t } = schema;
  const rows = await db
    .select({
      id: assets.id,
      title: assets.title,
      level: assets.level,
      durationSec: assets.durationSec,
      lines: t.lines,
      source: t.source,
      hasPortuguese: t.hasPortuguese,
      estimatedLines: t.estimatedLines,
    })
    .from(assets)
    .leftJoin(t, eq(t.assetId, assets.id))
    .where(eq(assets.kind, "lesson"))
    .orderBy(asc(assets.title));
  const selected = rows.find((r) => r.id === id) ?? null;
  const withScript = rows.filter((r) => r.lines).length;
  const groups: { level: Level | null; items: typeof rows }[] = [
    ...LEVELS.map((level) => ({ level, items: rows.filter((r) => r.level === level) })),
    { level: null, items: rows.filter((r) => !r.level) },
  ].filter((g) => g.items.length > 0);

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Transcripts</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Paste or upload each lesson&apos;s script. Listeners see it scroll under &ldquo;Now playing&rdquo;, in English, English + Portuguese or
        Portuguese. Lines without times get estimated from the audio length. {withScript} of {rows.length} lessons have a transcript.
      </p>

      {selected ? (
        <TranscriptEditor
          key={selected.id}
          className="mt-8"
          lesson={{
            id: selected.id,
            title: selected.title,
            level: selected.level,
            durationSec: selected.durationSec,
            source: selected.source ?? "",
            saved: selected.lines !== null,
          }}
        />
      ) : null}

      {rows.length === 0 ? (
        <EmptyState
          className="mt-10"
          icon={ScrollText}
          title="No lessons yet"
          description="Upload lessons in the Library first; then add their scripts here."
        />
      ) : (
        <div className="mt-10 grid gap-8">
          {groups.map((g) => (
            <section key={g.level ?? "none"} aria-label={g.level ? LEVEL_LABELS[g.level] : "No level"}>
              <h2 className={cn("text-sm font-semibold uppercase tracking-widest", g.level ? LEVEL_STYLE[g.level].text : "text-muted-foreground")}>
                {g.level ? LEVEL_LABELS[g.level] : "No level"}
              </h2>
              <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-surface">
                {g.items.map((r) => (
                  <li key={r.id}>
                    <Link
                      href={`/studio/transcripts?id=${r.id}`}
                      aria-current={r.id === selected?.id ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-3 px-4 py-3 text-sm transition-colors duration-200 hover:bg-accent",
                        r.id === selected?.id && "bg-accent",
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate font-medium">{r.title}</span>
                      <span className="font-mono text-xs text-muted-foreground">{formatDuration(r.durationSec)}</span>
                      {r.lines ? (
                        <span className="rounded-full border border-cyan/40 bg-cyan/10 px-2 py-0.5 text-xs text-cyan">
                          {r.lines.length} lines{r.hasPortuguese ? " · EN + PT" : " · EN"}
                          {r.estimatedLines ? ` · ${r.estimatedLines} estimated` : ""}
                        </span>
                      ) : (
                        <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">No transcript</span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
