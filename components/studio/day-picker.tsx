"use client";

import { ALL_DAYS, WEEKDAYS, WEEKDAY_LABELS, WEEKDAY_SHORT, dayBit } from "@/lib/scheduler";
import { cn } from "@/lib/utils";

/**
 * Weekday picker for lessons (CLAUDE.md §16): any set of Mon–Sun (no "Every day" button, owner request 20 Dec 2026;
 * a lesson for the whole week has all seven ticked). 0 = nothing picked yet: forms refuse to save or upload it.
 * Controlled (value/onChange); with `name`, it also posts the mask in a hidden input for forms.
 */
export function DayPicker({
  value,
  onChange,
  name,
  disabled,
  className,
}: {
  value: number;
  onChange: (days: number) => void;
  name?: string;
  disabled?: boolean;
  className?: string;
}) {
  const days = value & ALL_DAYS;
  const chip = (on: boolean) =>
    cn(
      "cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-200 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
      on ? "border-signal/60 bg-signal/15 text-signal" : "border-border text-muted-foreground hover:text-foreground",
    );

  return (
    <fieldset disabled={disabled} className={cn("flex flex-wrap items-center gap-1", className)}>
      <legend className="sr-only">Days this lesson airs</legend>
      {name ? <input type="hidden" name={name} value={days} /> : null}
      {WEEKDAYS.map((w) => {
        const on = (days & dayBit(w)) !== 0;
        return (
          <label key={w} className={chip(on)} title={WEEKDAY_LABELS[w]}>
            <input type="checkbox" checked={on} onChange={() => onChange(days ^ dayBit(w))} className="sr-only" aria-label={WEEKDAY_LABELS[w]} />
            {WEEKDAY_SHORT[w]}
          </label>
        );
      })}
      {days === 0 ? <span className="ml-1 text-xs text-destructive">Pick at least one day</span> : null}
    </fieldset>
  );
}
