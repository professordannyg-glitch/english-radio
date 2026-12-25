import type { Metadata } from "next";
import { scheduledCounts } from "@/lib/level-guard";
import Link from "next/link";
import { and, count, desc, eq, isNull, or, sql, sum, type SQL } from "drizzle-orm";
import { Music, Search } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { AssetRow, type AssetRowData } from "@/components/studio/asset-row";
import { UploadPanel } from "@/components/studio/upload-panel";
import { ClearDayButton } from "@/components/studio/clear-day-button";
import { getDb, schema } from "@/lib/db";
import { KIND_LABELS, UPLOAD_KINDS, itemsForDay, parseDayFilter, parseLibraryQuery, parseWeekFilter } from "@/lib/library";
import { serverEnv } from "@/lib/env";
import {
  LEVELS,
  LEVEL_LABELS,
  WEEKDAYS,
  WEEKDAY_LABELS,
  WEEKDAY_SHORT,
  WEEKS,
  dayClock,
  formatDuration,
  formatHours,
  weekdayOf,
  type Level,
  type Week,
  type Weekday,
} from "@/lib/scheduler";
import { ensureWeekChanges } from "@/lib/week-state";
import { weekAt } from "@/lib/weeks";
import { cn } from "@/lib/utils";

export const runtime = "nodejs";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Library" };

const FILTERS = [null, ...UPLOAD_KINDS, "music_bed", "bed"] as const;

export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const { q, kind } = parseLibraryQuery(params);
  // Day view (§16): by default the list shows only what airs today; a day tab shows only what airs that day.
  const station = serverEnv.station();
  const clock = dayClock(Date.now(), station.epochUTCms);
  const today = weekdayOf(clock.dayIndex, station.epochUTCms);
  // Week tabs (§19): the active week by default; "none" = items kept without a week.
  const activeWeek = weekAt(await ensureWeekChanges(clock.dayIndex), clock.dayIndex, clock.secondsOfDay);
  const week: Week | "none" = parseWeekFilter(params) ?? activeWeek;
  const day: Weekday | "all" = parseDayFilter(params) ?? (week === "none" ? "all" : today);
  const { assets } = schema;
  const db = getDb();

  const inWeek = week === "none" ? and(isNull(assets.week), eq(assets.isStationBed, false))! : or(eq(assets.week, week), eq(assets.isStationBed, true))!;
  const conditions: SQL[] = [inWeek];
  if (kind) conditions.push(eq(assets.kind, kind));
  if (q) {
    const has = (column: typeof assets.title | typeof assets.artist) => sql`instr(lower(${column}), ${q.toLowerCase()}) > 0`;
    const match = or(has(assets.title), has(assets.artist));
    if (match) conditions.push(match);
  }

  const [rows, totals, scheduled, perWeek] = await Promise.all([
    db
      .select()
      .from(assets)
      .where(and(...conditions))
      .orderBy(desc(assets.createdAt))
      .limit(3000),
    db
      .select({ kind: assets.kind, level: assets.level, items: count(), seconds: sum(assets.durationSec) })
      .from(assets)
      .where(inWeek)
      .groupBy(assets.kind, assets.level),
    scheduledCounts(),
    db.select({ week: assets.week, n: count() }).from(assets).where(and(eq(assets.kind, "lesson"), eq(assets.isStationBed, false))).groupBy(assets.week),
  ]);
  const lessonsInWeek = (w: Week | null) => perWeek.find((r) => r.week === w)?.n ?? 0;
  const noDay = (
    await db.select({ n: count() }).from(assets).where(and(eq(assets.kind, "lesson"), eq(assets.days, 0), inWeek))
  )[0]?.n ?? 0;
  const untagged = totals.filter((t) => t.kind === "lesson" && t.level === null).reduce((n, t) => n + t.items, 0);

  const totalItems = totals.reduce((n, t) => n + t.items, 0);
  const lessonSeconds = (level: Level | null) =>
    Number(totals.find((t) => t.kind === "lesson" && t.level === level)?.seconds ?? 0);
  const countOf = (k: string) => totals.filter((t) => t.kind === k).reduce((n, t) => n + t.items, 0);
  const data: AssetRowData[] = itemsForDay(rows, day).map((a) => ({
    id: a.id,
    kind: a.kind,
    level: a.level,
    days: a.days,
    week: a.week,
    title: a.title,
    artist: a.artist,
    weight: a.weight,
    durationLabel: formatDuration(a.durationSec),
    isStationBed: a.isStationBed,
    scheduledCount: scheduled.get(a.id) ?? 0,
  }));
  const dayLessons = day === "all" ? [] : data.filter((a) => a.kind === "lesson");
  const hrefFor = (k: (typeof FILTERS)[number], d: Weekday | "all" | null = day === today ? null : day, w: Week | "none" = week) => {
    const p = new URLSearchParams();
    if (w !== activeWeek) p.set("week", String(w));
    if (q) p.set("q", q);
    if (k) p.set("kind", k);
    if (d) p.set("day", d);
    const s = p.toString();
    return s ? `/studio/library?${s}` : "/studio/library";
  };

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {week === "none" ? "No week" : `Week ${week}`} lessons: {LEVELS.map((l) => `${LEVEL_LABELS[l]} ${formatHours(lessonSeconds(l))}`).join(" · ")}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Lessons and quotes play only in hours of their own level. Station IDs and Phrases play in every hour of their week and days.
          </p>
          {untagged > 0 ? (
            <p role="alert" className="mt-2 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {untagged} lesson{untagged === 1 ? " has" : "s have"} no level and will never air. Edit them and choose a level.
            </p>
          ) : null}
          {noDay > 0 ? (
            <p role="alert" className="mt-2 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {noDay} lesson{noDay === 1 ? " has" : "s have"} no day and won&apos;t air. Open{" "}
              <Link href={hrefFor(null, "all")} className="underline">
                All days
              </Link>{" "}
              and pick a day (✏️), or delete {noDay === 1 ? "it" : "them"}.
            </p>
          ) : null}
          <p className="mt-1 text-sm text-muted-foreground">
            {countOf("station_id")} station IDs · {countOf("phrase")} phrases ·{" "}
            {countOf("quote")} quotes{countOf("music_bed") ? ` · ${countOf("music_bed")} songs` : ""}
          </p>
        </div>
      </div>

      <nav aria-label="Week" className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {[...WEEKS, "none" as const].map((w) => (
          <Link
            key={w}
            href={hrefFor(kind, undefined, w)}
            aria-current={week === w ? "page" : undefined}
            className={cn(
              "rounded-xl border p-3 transition-colors duration-200",
              week === w ? "border-amber/60 bg-amber/10" : "border-border bg-surface hover:border-amber/40",
            )}
          >
            <span className={cn("block text-sm font-semibold", week === w && "text-amber")}>{w === "none" ? "No week" : `Week ${w}`}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {lessonsInWeek(w === "none" ? null : w)} lessons{w === activeWeek ? " · on air now" : w === "none" ? " · never air" : ""}
            </span>
          </Link>
        ))}
      </nav>

      <UploadPanel className="mt-6" viewWeek={week === "none" ? null : week} viewDay={day === "all" ? null : day} />

      {totalItems <= 1 && !q && !kind && perWeek.length === 0 ? (
        <EmptyState
          className="mt-10"
          icon={Music}
          title="Your library is empty"
          description="Upload your lessons, station IDs and Phrases of the Hour above. Length is read automatically."
        />
      ) : (
        <section aria-label="Library items" className="mt-10">
          <nav aria-label="Show what airs on" className="-mx-1 mb-3 flex gap-1 overflow-x-auto px-1 pb-1">
            {[...WEEKDAYS, "all" as const].map((d) => (
              <Link
                key={d}
                href={hrefFor(kind, d === today ? null : d)}
                aria-current={day === d ? "page" : undefined}
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-200",
                  day === d ? "border-signal/60 bg-signal/15 text-signal" : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {d === "all" ? "All days" : WEEKDAY_SHORT[d]}
                {d === today ? <span className="ml-1 text-[10px] opacity-70">today</span> : null}
              </Link>
            ))}
          </nav>
          <p className="mb-4 text-sm text-muted-foreground">
            {day === "all" ? (
              week === "none" ? "Items without a week. They are kept but never air: give them a week (✏️) or delete them." : `Everything in Week ${week}, every day.`
            ) : (
              <>
                <span className="font-medium text-foreground">
                  {week === "none" ? "No week" : `Week ${week}`}, {WEEKDAY_LABELS[day]}
                  {week === activeWeek && day === today ? " (on air today)" : ""}
                </span>
                {": "}
                {LEVELS.map((l) => `${LEVEL_LABELS[l]} ${dayLessons.filter((a) => a.level === l).length}`).join(" · ")} lessons, plus the
                day&apos;s station IDs, phrases and quotes. The <span aria-hidden>📅−</span> button takes an item off{" "}
                {WEEKDAY_LABELS[day]} only.
              </>
            )}
          </p>
          {day !== "all" && dayLessons.length > 0 ? (
            <div className="mb-4">
              <ClearDayButton week={week === "none" ? null : week} day={day} count={dayLessons.length} />
            </div>
          ) : null}
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <nav aria-label="Filter by kind" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
              {FILTERS.map((k) => (
                <Link
                  key={k ?? "all"}
                  href={hrefFor(k)}
                  aria-current={kind === k ? "page" : undefined}
                  className={cn(
                    "shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-200",
                    kind === k
                      ? "border-amber/60 bg-amber/10 text-amber"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {k ? KIND_LABELS[k] : "All"}
                </Link>
              ))}
            </nav>
            <form role="search" className="relative md:w-72">
              {kind ? <input type="hidden" name="kind" value={kind} /> : null}
              {week !== activeWeek ? <input type="hidden" name="week" value={week} /> : null}
              {day !== today ? <input type="hidden" name="day" value={day} /> : null}
              <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                name="q"
                defaultValue={q}
                placeholder="Search title or artist"
                aria-label="Search title or artist"
                className="h-11 w-full rounded-full border border-border bg-surface pl-10 pr-4 text-sm placeholder:text-muted-foreground/70 focus:border-amber/60 focus:outline-none"
              />
            </form>
          </div>

          {data.length === 0 ? (
            <p className="mt-10 text-center text-sm text-muted-foreground">
              {day === "all" ? "Nothing matches that search." : `Nothing matches on ${WEEKDAY_LABELS[day]}. Try All days.`}
            </p>
          ) : (
            <ul className="mt-6 divide-y divide-border rounded-xl border border-border bg-surface">
              {data.map((a) => (
                <AssetRow key={`${a.id}-${a.week}-${a.days}`} asset={a} viewDay={day === "all" ? null : day} />
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
