import type { Metadata } from "next";
import Link from "next/link";
import { ScrollText } from "lucide-react";
import { asc, eq, sql } from "drizzle-orm";
import { EmptyState } from "@/components/empty-state";
import { SyncPreview } from "@/components/studio/sync-preview";
import { TranscriptEditor } from "@/components/studio/transcript-editor";
import { WeekImporter } from "@/components/studio/week-importer";
import { getDb, schema } from "@/lib/db";
import { LEVEL_STYLE } from "@/lib/level-style";
import { parseWeekFilter } from "@/lib/library";
import { loadPreviewLesson } from "@/lib/preview-lesson";
import { LEVELS, LEVEL_LABELS, WEEKDAYS, WEEKDAY_LABELS, WEEKS, dayFits, formatDuration, type Level, type Week, type Weekday } from "@/lib/scheduler";
import type { TranscriptFacts } from "@/lib/weeks";
import { getWeekOverview } from "@/lib/week-overview";
import { cn } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Transcripts" };

export default async function TranscriptsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const { assets, lessonTranscripts: t } = schema;
  const db = getDb();
  // The scripts themselves are large, so only the lesson being edited or previewed loads its own.
  const all = await db
    .select({
      id: assets.id, title: assets.title, artist: assets.artist, kind: assets.kind, level: assets.level, days: assets.days, week: assets.week,
      weight: assets.weight, durationSec: assets.durationSec, url: assets.blobUrl,
      version: t.version, proven: t.syncProvenVersion, proof: t.syncProof, portuguese: t.hasPortuguese, estimated: t.estimatedLines,
      lines: sql<number | null>`jsonb_array_length(${t.lines})`, doubts: sql<number | null>`jsonb_array_length(${t.doubts})`,
    })
    .from(assets)
    .leftJoin(t, eq(t.assetId, assets.id))
    .where(eq(assets.isStationBed, false))
    .orderBy(asc(assets.title));

  const picked = all.find((r) => r.kind === "lesson" && (r.id === params.id || r.id === params.lesson));
  const asked = picked ? (picked.week === null ? "none" : (picked.week as Week)) : parseWeekFilter(params);
  const week: Week | "none" = asked ?? (await getWeekOverview()).next;
  const mine = all.filter((r) => (week === "none" ? r.week === null : r.week === week));
  const lessons = mine.filter((r) => r.kind === "lesson");
  const day = WEEKDAYS.find((d) => d === params.day) ?? null;
  const shown = day ? lessons.filter((r) => dayFits(r, day)) : lessons;
  const waiting = (r: (typeof all)[number]) => r.version !== null && !r.estimated && r.proven !== r.version;
  const queue = shown.filter(waiting);

  const [editing] = picked && picked.id === params.id ? await db.select({ source: t.source }).from(t).where(eq(t.assetId, picked.id)).limit(1) : [];
  const preview = picked && picked.id === params.lesson ? await loadPreviewLesson(picked.id) : null;
  const href = (q: Record<string, string>) => `/studio/transcripts?${new URLSearchParams({ week: String(week), ...(day ? { day } : {}), ...q }).toString()}`;
  const next = preview ? (queue[(queue.findIndex((r) => r.id === preview.id) + 1) % Math.max(1, queue.length)] ?? null) : null;

  const facts: [string, TranscriptFacts][] = lessons.flatMap((r) =>
    r.version ? [[r.id, { portuguese: r.portuguese === true, proven: !r.estimated && r.proven === r.version }]] : [],
  );
  const groups: { level: Level | null; items: typeof shown }[] = [
    ...LEVELS.map((level) => ({ level, items: shown.filter((r) => r.level === level) })),
    { level: null, items: shown.filter((r) => !r.level) },
  ].filter((g) => g.items.length > 0);
  const tab = (on: boolean) => cn("rounded-full border px-3 py-1.5 text-sm transition-colors duration-200", on ? "border-amber/60 bg-amber/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground");

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Transcripts</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Choose a week, give the script PDFs, check the report, import. Then listen to each lesson and approve its sync. An approved week goes on air by itself on its Monday.
      </p>

      <nav aria-label="Week" className="mt-6 flex flex-wrap gap-2">
        {[...WEEKS, "none" as const].map((w) => (
          <Link key={w} href={`/studio/transcripts?week=${w}`} aria-current={w === week ? "page" : undefined} className={tab(w === week)}>
            {w === "none" ? "No week" : `Week ${w}`}
          </Link>
        ))}
      </nav>

      {week !== "none" ? (
        <WeekImporter
          key={week}
          week={week}
          lessons={lessons.map(({ id, title, kind, level, days, durationSec, url }) => ({ id, title, kind, level, days, week, durationSec, url }))}
          assets={mine.map(({ id, kind, title, artist, durationSec, weight, level, days }) => ({ id, kind, title, artist, durationSec, weight, level, days, week }))}
          facts={facts}
        />
      ) : null}

      {preview ? <SyncPreview key={preview.id} lesson={preview} nextHref={next && next.id !== preview.id ? href({ lesson: next.id }) : null} /> : null}
      {picked && picked.id === params.id ? (
        <TranscriptEditor
          key={picked.id}
          className="mt-8"
          lesson={{ id: picked.id, title: picked.title, level: picked.level, durationSec: picked.durationSec, source: editing?.source ?? "", saved: picked.version !== null }}
        />
      ) : null}

      <section aria-label="Lessons" className="mt-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{week === "none" ? "Lessons without a week" : `Lessons of Week ${week}`}</h2>
          <p className={cn("text-sm", queue.length ? "text-destructive" : "text-muted-foreground")}>
            {shown.filter((r) => r.version).length} of {shown.length} with a transcript · {queue.length} waiting for your approval
          </p>
        </div>
        <nav aria-label="Day" className="mt-3 flex flex-wrap gap-2">
          {[null, ...WEEKDAYS].map((d: Weekday | null) => (
            <Link key={d ?? "all"} href={`/studio/transcripts?week=${week}${d ? `&day=${d}` : ""}`} aria-current={d === day ? "page" : undefined} className={tab(d === day)}>
              {d ? WEEKDAY_LABELS[d] : "All days"}
            </Link>
          ))}
        </nav>
        {shown.length === 0 ? (
          <EmptyState className="mt-6" icon={ScrollText} title="No lessons here" description="Upload the MP3s in the Library first; then import their scripts here." />
        ) : (
          <div className="mt-6 grid gap-8">
            {groups.map((g) => (
              <section key={g.level ?? "none"} aria-label={g.level ? LEVEL_LABELS[g.level] : "No level"}>
                <h3 className={cn("text-sm font-semibold uppercase tracking-widest", g.level ? LEVEL_STYLE[g.level].text : "text-muted-foreground")}>
                  {g.level ? LEVEL_LABELS[g.level] : "No level"}
                </h3>
                <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-surface">
                  {g.items.map((r) => (
                    <li key={r.id} className={cn("flex flex-wrap items-center gap-3 px-4 py-3 text-sm", r.id === picked?.id && "bg-accent")}>
                      <span className="min-w-0 flex-1 basis-60 truncate font-medium">{r.title}</span>
                      <span className="font-mono text-xs text-muted-foreground">{formatDuration(r.durationSec)}</span>
                      <span className={cn("text-xs", !r.version || waiting(r) || r.estimated || !r.portuguese ? "text-destructive" : "text-emerald-300")}>
                        {!r.version
                          ? "No transcript"
                          : !r.portuguese
                            ? "No Portuguese"
                            : r.estimated
                              ? "Estimated times"
                              : waiting(r)
                                ? `Needs your approval${r.doubts ? ` · ${r.doubts} ${r.doubts === 1 ? "line" : "lines"} to check` : ""}`
                                : r.proof === "audio"
                                  ? "Ready · proven on the audio"
                                  : "Ready · approved by you"}
                      </span>
                      {r.version ? (
                        <Link href={href({ lesson: r.id })} className="text-xs text-cyan underline-offset-4 hover:underline">
                          Preview
                        </Link>
                      ) : null}
                      <Link href={href({ id: r.id })} className="text-xs text-cyan underline-offset-4 hover:underline">
                        Edit text
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
