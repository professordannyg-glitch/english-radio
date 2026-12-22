"use client";

import { useActionState } from "react";
import { CalendarX2 } from "lucide-react";
import { clearDay, type ActionResult } from "@/app/studio/library/actions";
import { Button } from "@/components/ui/button";
import { WEEKDAY_LABELS, type Weekday } from "@/lib/scheduler";

/** Day view (§16): takes every lesson of this week off this weekday only, after a confirmation. Other weeks, days and the files stay. */
export function ClearDayButton({ week, day, count }: { week: number | null; day: Weekday; count: number }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(clearDay, null);
  const label = `${week ? `Week ${week} ` : ""}${WEEKDAY_LABELS[day]}`;
  return (
    <form
      action={action}
      onSubmit={(e) => {
        const ok = window.confirm(
          `Remove all ${count} lesson${count === 1 ? "" : "s"} from ${label}?\n\n` +
            `Only ${label} changes: they keep their other days and no file is deleted. ` +
            `Lessons that had only ${label} stop airing until you pick a day for them (find them under All days).`,
        );
        if (!ok) e.preventDefault();
      }}
      className="flex flex-wrap items-center gap-2"
    >
      <input type="hidden" name="day" value={day} />
      <input type="hidden" name="week" value={week ?? ""} />
      <Button type="submit" variant="outline" size="sm" disabled={pending || count === 0} className="border-destructive/50 text-destructive hover:bg-destructive/10">
        <CalendarX2 />
        {pending ? "Removing…" : `Remove all lessons from ${label}`}
      </Button>
      {state ? (
        <span role={state.ok ? "status" : "alert"} className={state.ok ? "text-xs text-amber" : "text-xs text-destructive"}>
          {state.ok ? state.message : state.error}
        </span>
      ) : null}
    </form>
  );
}
