import type { Metadata } from "next";
import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { SyncPreview } from "@/components/studio/sync-preview";
import { WeekControls } from "@/components/studio/week-controls";
import { getDb, schema } from "@/lib/db";
import { LEVEL_STYLE } from "@/lib/level-style";
import { parseLevel, parseWeekFilter } from "@/lib/library";
import { loadPreviewLesson } from "@/lib/preview-lesson";
import { LESSONS_PER_LEVEL_DAY, LEVEL_DAY_MIN_SEC, LEVEL_LABELS, WEEKDAYS, WEEKDAY_LABELS, WEEKS, dayFits, formatDuration, type Week } from "@/lib/scheduler";
import { specialOfTitle } from "@/lib/specials";
import { weekOfFile } from "@/lib/transcript-import";
import { readImportFiles } from "@/lib/transcript-store";
import { getWeekOverview } from "@/lib/week-overview";
import { missingMinutes, totalMinutes } from "@/lib/weeks";
import { cn } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Importing a whole week saves up to 420 transcripts. */
export const maxDuration = 300;
export const metadata: Metadata = { title: "Weeks" };

function preparedFiles(): Record<Week, number> {
  const files = readImportFiles();
  return Object.fromEntries(WEEKS.map((w) => [w, files.filter((f) => weekOfFile(f.file) === w).length])) as Record<Week, number>;
}

export default async function WeeksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const o = await getWeekOverview();
  const picked = parseWeekFilter(params);
  const week: Week = picked && picked !== "none" ? picked : o.next;
  const day = WEEKDAYS.find((d) => d === params.day) ?? "mon";
  const level = parseLevel(params.level) ?? "beginner";
  const r = o.readiness[week];
  const files = preparedFiles();

  const { assets, lessonTranscripts: t } = schema;
  const lessons = (
    await getDb()
      .select({ id: assets.id, title: assets.title, kind: assets.kind, days: assets.days, durationSec: assets.durationSec, version: t.version, estimated: t.estimatedLines, proven: t.syncProvenVersion, proof: t.syncProof, portuguese: t.hasPortuguese })
      .from(assets)
      .leftJoin(t, eq(t.assetId, assets.id))
      .where(and(eq(assets.kind, "lesson"), eq(assets.week, week), eq(assets.level, level)))
      .orderBy(asc(assets.title))
  ).filter((a) => dayFits(a, day) && specialOfTitle(a.title) === null); // a special's lessons don't belong to a week (§22)
  const picks = lessons.find((l) => l.id === params.lesson);
  const preview = picks ? await loadPreviewLesson(picks.id) : null;
  const href = (q: Record<string, string>) => `/studio/weeks?${new URLSearchParams({ week: String(week), day, level, ...q }).toString()}`;

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Weeks</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        One week plays at a time, Monday to Sunday. Every Monday at 00:00 the next one starts by itself if it is Ready; if not, the current week plays again.
      </p>

      <nav aria-label="Week" className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {WEEKS.map((w) => {
          const x = o.readiness[w];
          const onAir = w === o.active;
          return (
            <Link
              key={w}
              href={`/studio/weeks?week=${w}`}
              aria-current={w === week ? "page" : undefined}
              className={cn(
                "rounded-xl border p-3 transition-colors duration-200",
                w === week ? "border-amber/60 bg-amber/10" : "border-border bg-surface hover:border-amber/40",
              )}
            >
              <span className="block text-sm font-semibold">
                Week {w}
                {onAir ? <span className="ml-2 text-xs text-amber">On air</span> : null}
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{x.lessons} lessons</span>
              <span className={cn("mt-1 block text-xs font-medium", x.ready ? "text-emerald-300" : "text-destructive")}>{x.ready ? "Ready" : "Not Ready"}</span>
            </Link>
          );
        })}
      </nav>

      <section aria-label={`Week ${week}`} className="mt-8">
        <h2 className="text-lg font-semibold">
          Week {week}
          {week === o.active ? " · on air now" : ""}
        </h2>
        {week === o.active && o.heldReason ? <p className="mt-1 text-sm text-destructive">Playing again because the next week wasn&apos;t ready: {o.heldReason}</p> : null}
        {r.blockers.length ? (
          <div role="alert" className="mt-3 rounded-lg border border-destructive/60 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            <p className="font-semibold">{week === o.active ? "This week keeps playing until the next one is Ready. To be complete itself it still needs:" : "Missing before this week can start:"}</p>
            <ul className="mt-1 max-h-48 list-disc overflow-y-auto pl-5 text-xs">
              {r.blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="mt-2 text-sm text-emerald-300">Everything is in place.</p>
        )}
        <WeekControls
          key={week}
          week={week}
          active={week === o.active}
          canStart={!r.hasEmpty}
          scriptFiles={r.noTranscript + r.notProven > 0 ? files[week] : 0}
        />

        <p className="mt-6 text-xs text-muted-foreground">
          Minutes are the total length of the different lessons of that day and level, each counted once. Ready needs {LESSONS_PER_LEVEL_DAY} lessons, {LEVEL_DAY_MIN_SEC / 60} minutes, station IDs, a Phrase of the Day, music beds, and every transcript with Portuguese and proven sync.
        </p>
        <div className="mt-3 max-h-[32rem] overflow-auto rounded-xl border border-border">
          <table className="w-full min-w-[56rem] text-left text-xs tabular-nums">
            <caption className="sr-only">What each day and level of Week {week} has and still needs</caption>
            <thead className="sticky top-0 bg-surface text-muted-foreground">
              <tr>
                {["Day", "Level", "Lessons", "Minutes", "Missing", "Fillers", "Transcripts", "Sync", "Status"].map((h) => (
                  <th key={h} scope="col" className="px-3 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.cells.map((c) => {
                const here = c.weekday === day && c.level === level;
                const bad = (yes: boolean) => cn("px-3 py-2", yes && "text-destructive");
                const { stationIds, phrases, musicBeds } = c.fillers;
                const noFillers = [stationIds ? "" : "station IDs", phrases ? "" : "phrase", musicBeds ? "" : "music beds"].filter(Boolean);
                return (
                  <tr key={`${c.weekday}-${c.level}`} className={cn("border-t border-border", here && "bg-cyan/10")}>
                    <th scope="row" className="px-3 py-2 font-medium">
                      {WEEKDAY_LABELS[c.weekday]}
                    </th>
                    <td className={cn("px-3 py-2 font-semibold", LEVEL_STYLE[c.level].text)}>
                      <Link href={href({ day: c.weekday, level: c.level })} className="underline-offset-4 hover:underline">
                        {LEVEL_LABELS[c.level]}
                      </Link>
                    </td>
                    <td className={bad(c.count < LESSONS_PER_LEVEL_DAY)}>
                      {c.count} of {LESSONS_PER_LEVEL_DAY}
                    </td>
                    <td className={bad(c.missingSec > 0)}>{totalMinutes(c.haveSec).toFixed(1)}</td>
                    <td className={bad(c.missingSec > 0)}>{c.missingSec > 0 ? `${missingMinutes(c.missingSec)} min` : "0"}</td>
                    <td className={bad(noFillers.length > 0)}>{noFillers.length ? `No ${noFillers.join(", ")}` : "Present"}</td>
                    <td className={bad(c.count === 0 || c.noTranscript + c.noPortuguese > 0)}>
                      {c.count === 0 ? "None" : c.noTranscript ? `${c.noTranscript} missing` : c.noPortuguese ? `${c.noPortuguese} without PT` : "All imported"}
                    </td>
                    <td className={bad(c.count === 0 || c.noTranscript + c.notProven > 0)}>
                      {c.count > 0 && c.noTranscript + c.notProven === 0 ? "Proven" : c.count ? `${c.noTranscript + c.notProven} not proven` : "None"}
                    </td>
                    <td className={cn("px-3 py-2 font-semibold", c.ready ? "text-emerald-300" : "text-destructive")}>{c.ready ? "Ready" : "Not Ready"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {preview ? (
        <SyncPreview key={preview.id} lesson={preview} />
      ) : null}

      <section aria-label="Lessons" className="mt-8">
        <h2 className="text-sm font-semibold">
          {WEEKDAY_LABELS[day]} · {LEVEL_LABELS[level]}
        </h2>
        {lessons.length === 0 ? (
          <p className="mt-2 text-sm text-destructive">
            No lessons yet.{" "}
            <Link href={`/studio/library?week=${week}&day=${day}`} className="underline">
              Upload them in the Library
            </Link>
            .
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-surface">
            {lessons.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1 truncate">{l.title}</span>
                <span className="font-mono text-xs text-muted-foreground">{formatDuration(l.durationSec)}</span>
                <span className={cn("text-xs", l.version && l.portuguese && !l.estimated && l.proven === l.version ? "text-muted-foreground" : "text-destructive")}>
                  {!l.version
                    ? "No transcript"
                    : !l.portuguese
                      ? "No Portuguese"
                      : l.estimated
                        ? "Estimated times"
                        : l.proven !== l.version
                          ? "Needs your approval"
                          : l.proof === "audio"
                            ? "Sync proven on the audio"
                            : "Sync approved by you"}
                </span>
                <Link href={href({ lesson: l.id })} className="text-xs text-cyan underline-offset-4 hover:underline">
                  Preview
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
