"use client";

import { useState } from "react";
import { CalendarDays, CircleAlert } from "lucide-react";
import { LEVEL_STYLE } from "@/lib/level-style";
import {
  LEVELS,
  LEVEL_LABELS,
  WEEKDAYS,
  WEEKDAY_LABELS,
  WEEKDAY_SHORT,
  LESSONS_PER_LEVEL_DAY,
  cefrLabel,
  formatDuration,
  halfDayFit,
  lessonsForDay,
  type Level,
  type SegmentKind,
  type Weekday,
} from "@/lib/scheduler";
import { cn } from "@/lib/utils";

export interface WeekLesson {
  id: string;
  kind: SegmentKind;
  title: string;
  level: Level | null;
  days: number;
  weight: number;
  durationSec: number;
  durationLabel: string;
}

/** Studio: the week by level (CLAUDE.md §16, §17). One tab per weekday; each level lists the lessons that air
 * that day (one cycle 00:00–11:59, repeated once in a new order 12:00–23:59). Red when a level has no lesson
 * that day, or too few to fill its 3 hours without repeating. */
export function WeekPlan({
  lessons,
  today,
  lessonRoomSec,
  week,
}: {
  lessons: WeekLesson[];
  today: Weekday;
  /** Lesson time in one level hour (an hour minus the station ID and phrase). */
  lessonRoomSec: number;
  /** The active week: only its lessons are passed in. */
  week: number;
}) {
  const [day, setDay] = useState<Weekday>(today);
  const status = (level: Level, w: Weekday) => {
    const { pool } = lessonsForDay(lessons, level, w);
    return { pool, fit: halfDayFit(pool.map((l) => l.durationSec), lessonRoomSec) };
  };
  const empty = (w: Weekday) =>
    LEVELS.filter((l) => {
      const r = status(l, w);
      return r.pool.length === 0 || r.fit.short;
    });

  return (
    <section
      aria-labelledby="week-plan-heading"
      className="mb-6 rounded-xl border border-border bg-surface p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-center gap-2">
        <CalendarDays aria-hidden className="size-4 text-signal" />
        <h2 id="week-plan-heading" className="text-sm font-semibold">
          Week {week}: lessons by weekday
        </h2>
        <p className="w-full text-xs text-muted-foreground sm:ml-auto sm:w-auto">
          Set a lesson&apos;s days in the Library. Each level plays all its
          lessons for the day once from 00:00 to 11:59, then once more in a
          new order from 12:00 to 23:59.
        </p>
      </div>

      <div
        role="tablist"
        aria-label="Weekday"
        className="mt-4 flex gap-1 overflow-x-auto"
      >
        {WEEKDAYS.map((w) => {
          const missing = empty(w).length > 0;
          return (
            <button
              key={w}
              type="button"
              role="tab"
              id={`week-tab-${w}`}
              aria-selected={day === w}
              aria-controls="week-panel"
              onClick={() => setDay(w)}
              title={
                missing
                  ? `${WEEKDAY_LABELS[w]}: some levels have too few lessons`
                  : WEEKDAY_LABELS[w]
              }
              className={cn(
                "relative shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-200",
                day === w
                  ? "border-signal/60 bg-signal/15 text-signal"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {WEEKDAY_SHORT[w]}
              {w === today ? (
                <span className="ml-1 text-[10px] opacity-70">today</span>
              ) : null}
              {missing ? (
                <span
                  aria-hidden
                  className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-destructive"
                />
              ) : null}
            </button>
          );
        })}
      </div>

      <div
        id="week-panel"
        role="tabpanel"
        aria-labelledby={`week-tab-${day}`}
        className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        {LEVELS.map((level) => {
          const { pool, fit } = status(level, day);
          const none = pool.length === 0;
          const warn = none || fit.short;
          return (
            <div
              key={level}
              className={cn(
                "rounded-lg border p-3",
                warn
                  ? "border-destructive/60 bg-destructive/10"
                  : "border-border bg-background/40",
              )}
            >
              <p className="flex items-center gap-2 text-xs font-semibold">
                <span
                  aria-hidden
                  className={cn("size-2 rounded-full", LEVEL_STYLE[level].dot)}
                />
                <span className={LEVEL_STYLE[level].text}>
                  {LEVEL_LABELS[level]}
                </span>
                <span className="text-muted-foreground">
                  · {cefrLabel(level)}
                </span>
              </p>
              {none ? (
                <p
                  role="alert"
                  className="mt-2 flex items-start gap-1.5 text-xs text-destructive"
                >
                  <CircleAlert
                    aria-hidden
                    className="mt-0.5 size-3.5 shrink-0"
                  />
                  No {LEVEL_LABELS[level]} lessons on {WEEKDAY_LABELS[day]}:
                  these hours play only station IDs, phrases and beds.
                </p>
              ) : (
                <>
                  <p className="mt-2 text-[11px] uppercase tracking-wide text-muted-foreground">
                    {pool.length} of {LESSONS_PER_LEVEL_DAY} lessons ·{" "}
                    {formatDuration(fit.haveSec)} of {formatDuration(fit.needSec)}
                  </p>
                  {fit.short ? (
                    <p
                      role="alert"
                      className="mt-1 flex items-start gap-1.5 text-xs text-destructive"
                    >
                      <CircleAlert
                        aria-hidden
                        className="mt-0.5 size-3.5 shrink-0"
                      />
                      Too few lessons for 3 hours: they repeat before 12:00
                      (after all of them aired). Add about{" "}
                      {formatDuration(fit.needSec - fit.haveSec)} more.
                    </p>
                  ) : null}
                  <ul className="mt-1 space-y-1">
                    {pool.map((l) => (
                      <li key={l.id} className="flex gap-2 text-xs">
                        <span className="min-w-0 flex-1 truncate">
                          {l.title}
                        </span>
                        <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                          {l.durationLabel}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
