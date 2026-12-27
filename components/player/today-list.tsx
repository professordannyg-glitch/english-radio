"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LEVEL_LABELS, cefrLabel, formatLocalTime, upcomingHours, type Level } from "@/lib/scheduler";
import { LEVEL_STYLE } from "@/lib/level-style";
import { cn } from "@/lib/utils";

const LEVEL_NOTES: Record<Level, string> = {
  beginner: "Greetings, numbers, basic phrases · Listen and Repeat",
  elementary: "Daily routines, food, family · simple dialogues",
  intermediate: "Conversations, phrasal verbs, pronunciation tips",
  advanced: "News-style English, idioms, TOEFL/IELTS phrases, stories",
};

/** Hours shown while the list is closed: one of each level. */
const CLOSED_HOURS = 4;

interface Props {
  epochUTCms: number;
  dayIndex: number;
  secondsOfDay: number;
  nextLevel: string;
  nextLevelUTCms: number;
  className?: string;
}

/** The next 24 hours by level (4 while closed, the current hour first), in the listener's own time zone (rendered after mount: the server can't know it). */
export function TodayList({ epochUTCms, dayIndex, secondsOfDay, nextLevel, nextLevelUTCms, className }: Props) {
  const [zone, setZone] = useState<string | null>(null);
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);

  const [open, setOpen] = useState(false);
  const listId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const toggle = () => {
    // Closing from the end of the list: bring its start back, so nobody is left somewhere down the page.
    if (open && (sectionRef.current?.getBoundingClientRect().top ?? 0) < 0) {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      sectionRef.current?.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
    }
    setOpen(!open);
  };

  const hourIndex = Math.floor(secondsOfDay / 3600);
  const hours = upcomingHours({ dayIndex, secondsOfDay: hourIndex * 3600 }, epochUTCms, 24);

  const row = (h: (typeof hours)[number]) => (
    <li
      key={h.startUTCms}
      aria-current={h.isNow ? "time" : undefined}
      className={cn(
        "relative flex items-center gap-4 overflow-hidden rounded-2xl border px-4 py-3.5 transition-colors duration-200",
        h.isNow ? "border-cyan/60 bg-cyan/10 shadow-[0_0_28px_-10px_rgb(34_211_238/0.6)]" : "border-white/[0.07] bg-white/[0.025] hover:bg-white/[0.05]",
      )}
    >
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", LEVEL_STYLE[h.level].bar)} />
      <span className="min-w-12 shrink-0 whitespace-nowrap font-mono text-sm tabular-nums text-muted-foreground">
        {zone ? formatLocalTime(h.startUTCms) : "--:--"}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          <span className={LEVEL_STYLE[h.level].text}>{LEVEL_LABELS[h.level]}</span>
          <span className={cn("rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold leading-none tracking-wide", LEVEL_STYLE[h.level].chip)}>
            {cefrLabel(h.level)}
          </span>
        </span>
        <span className="mt-0.5 block break-words text-xs text-muted-foreground">{LEVEL_NOTES[h.level]}</span>
      </span>
      {h.isNow ? (
        <span className="shrink-0 rounded-full border border-onair/50 bg-onair/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.2em] text-red-300">
          Now
        </span>
      ) : null}
    </li>
  );

  return (
    <section ref={sectionRef} aria-labelledby="today-heading" className={cn("scroll-mt-6", className)}>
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
      <ol className="mt-6 space-y-2">{hours.slice(0, CLOSED_HOURS).map(row)}</ol>
      {/* The other 20 hours slide open: the grid row grows from nothing to their real height, so nothing is ever cut. */}
      <div id={listId} inert={!open} className={cn("grid transition-[grid-template-rows,opacity] duration-400 ease-out", open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
        <div className="min-h-0 overflow-hidden">
          <ol start={CLOSED_HOURS + 1} className="space-y-2 pt-2">
            {hours.slice(CLOSED_HOURS).map(row)}
          </ol>
        </div>
      </div>
      <Button type="button" variant="outline" aria-expanded={open} aria-controls={listId} onClick={toggle} className="mt-4 h-11 w-full rounded-2xl">
        {open ? "Show less" : "See full 24 hours"}
        <ChevronDown aria-hidden className={cn("transition-transform duration-300", open && "rotate-180")} />
      </Button>
    </section>
  );
}
