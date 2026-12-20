"use client";

import { ALL_DAYS, WEEKDAYS, WEEKDAY_LABELS, WEEKDAY_SHORT, dayBit, normalizeDays } from "@/lib/scheduler";
import { cn } from "@/lib/utils";

/**
 * Weekday picker for lessons (CLAUDE.md §16): "Every day" or any set of weekdays.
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
  const days = normalizeDays(value);
  const everyDay = days === ALL_DAYS;
  const chip = (on: boolean) =>
    cn(
      "cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-200 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
      on ? "border-signal/60 bg-signal/15 text-signal" : "border-border text-muted-foreground hover:text-foreground",
    );
  const toggle = (bit: number) => {
    // From "Every day", a tick means "only this day". Unticking the last day goes back to Every day.
    const next = everyDay ? bit : days ^ bit;
    onChange(next === 0 ? ALL_DAYS : next);
  };

  return (
    <fieldset disabled={disabled} className={cn("flex flex-wrap items-center gap-1", className)}>
      <legend className="sr-only">Days this lesson airs</legend>
      {name ? <input type="hidden" name={name} value={days} /> : null}
      <label className={chip(everyDay)}>
        <input type="checkbox" checked={everyDay} onChange={() => onChange(ALL_DAYS)} className="sr-only" />
        Every day
      </label>
      {WEEKDAYS.map((w) => {
        const on = !everyDay && (days & dayBit(w)) !== 0;
        return (
          <label key={w} className={chip(on)} title={WEEKDAY_LABELS[w]}>
            <input type="checkbox" checked={on} onChange={() => toggle(dayBit(w))} className="sr-only" aria-label={WEEKDAY_LABELS[w]} />
            {WEEKDAY_SHORT[w]}
          </label>
        );
      })}
    </fieldset>
  );
}
