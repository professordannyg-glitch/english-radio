"use client";

import { useEffect, useState } from "react";
import { LEVEL_LABELS, cefrLabel, formatLocalTime, upcomingHours, type Level } from "@/lib/scheduler";
import { LEVEL_STYLE } from "@/lib/level-style";
import { cn } from "@/lib/utils";

const LEVEL_NOTES: Record<Level, string> = {
  beginner: "Greetings, numbers, basic phrases · Listen and Repeat",
  elementary: "Daily routines, food, family · simple dialogues",
  intermediate: "Conversations, phrasal verbs, pronunciation tips",
  advanced: "News-style English, idioms, TOEFL/IELTS phrases, stories",
};

interface Props {
  epochUTCms: number;
  dayIndex: number;
  secondsOfDay: number;
  nextLevel: string;
  nextLevelUTCms: number;
  className?: string;
}

/** The next 24 hours by level, in the listener's own time zone (rendered after mount: the server can't know it). */
export function TodayList({ epochUTCms, dayIndex, secondsOfDay, nextLevel, nextLevelUTCms, className }: Props) {
  const [zone, setZone] = useState<string | null>(null);
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);

  const hourIndex = Math.floor(secondsOfDay / 3600);
  const hours = upcomingHours({ dayIndex, secondsOfDay: hourIndex * 3600 }, epochUTCms, 24);

  return (
    <section aria-labelledby="today-heading" className={className}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="today-heading" className="text-lg font-semibold tracking-tight">
          Next 24 hours
        </h2>
        <p className="min-h-5 text-xs text-muted-foreground">{zone ? `Times in your zone · ${zone.replace(/_/g, " ")}` : ""}</p>
      </div>
      <p className="mt-2 min-h-5 text-sm text-muted-foreground">
        {zone ? (
          <>
            {nextLevel} starts at <span className="font-mono tabular-nums text-foreground">{formatLocalTime(nextLevelUTCms)}</span>. Each
            level comes back every 4 hours.
          </>
        ) : null}
      </p>
      <ol className="mt-6 space-y-2">
        {hours.map((h) => (
          <li
            key={h.startUTCms}
            className={cn(
              "relative flex items-center gap-4 overflow-hidden rounded-2xl border px-4 py-3.5 transition-colors duration-200",
              h.isNow ? "glass border-cyan/40" : "border-white/[0.07] bg-white/[0.025] hover:bg-white/[0.05]",
            )}
          >
            <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", LEVEL_STYLE[h.level].bar)} />
            <span className="w-12 shrink-0 font-mono text-sm tabular-nums text-muted-foreground">
              {zone ? formatLocalTime(h.startUTCms) : "--:--"}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                <span className={LEVEL_STYLE[h.level].text}>{LEVEL_LABELS[h.level]}</span>
                <span className={cn("rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold leading-none tracking-wide", LEVEL_STYLE[h.level].chip)}>
                  {cefrLabel(h.level)}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">{LEVEL_NOTES[h.level]}</span>
            </span>
            {h.isNow ? (
              <span className="shrink-0 rounded-full border border-onair/50 bg-onair/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.2em] text-red-300">
                Now
              </span>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
