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
  cefrLabel,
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
  durationLabel: string;
}

/** Studio: the week by level (CLAUDE.md §16). One tab per weekday; each level lists the lessons booked for
 * that day and how many "Every day" lessons back it up. A level with no lesson at all that day is red. */
export function WeekPlan({
  lessons,
  today,
}: {
  lessons: WeekLesson[];
  today: Weekday;
}) {
  const [day, setDay] = useState<Weekday>(today);
  const empty = (w: Weekday) =>
    LEVELS.filter((l) => {
      const r = lessonsForDay(lessons, l, w);
      return r.booked.length + r.everyDay.length === 0;
    });

  return (
    <section
      aria-labelledby="week-plan-heading"
      className="mb-6 rounded-xl border border-border bg-surface p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-center gap-2">
        <CalendarDays aria-hidden className="size-4 text-signal" />
        <h2 id="week-plan-heading" className="text-sm font-semibold">
          Lessons by weekday
        </h2>
        <p className="w-full text-xs text-muted-foreground sm:ml-auto sm:w-auto">
          Set a lesson&apos;s days in the Library. Each level+day rotates its
          own lessons; after them come lessons booked for all 7 days.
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
                  ? `${WEEKDAY_LABELS[w]}: some levels have no lessons`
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
          const { booked, everyDay } = lessonsForDay(lessons, level, day);
          const none = booked.length + everyDay.length === 0;
          return (
            <div
              key={level}
              className={cn(
                "rounded-lg border p-3",
                none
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
                    {booked.length
                      ? `${booked.length} booked for ${WEEKDAY_LABELS[day]}`
                      : `Nothing booked for ${WEEKDAY_LABELS[day]}`}
                  </p>
                  {booked.length ? (
                    <ul className="mt-1 space-y-1">
                      {booked.map((l) => (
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
                  ) : null}
                  <p className="mt-2 text-xs text-muted-foreground">
                    {everyDay.length
                      ? `${booked.length ? "Then" : "Plays"} ${everyDay.length} all-week lesson${everyDay.length === 1 ? "" : "s"} (booked for all 7 days)`
                      : "No all-week lessons to fall back on"}
                  </p>
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
