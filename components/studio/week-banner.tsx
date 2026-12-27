import Link from "next/link";
import { CalendarRange, CircleAlert } from "lucide-react";
import { getWeekOverview, type WeekOverview } from "@/lib/week-overview";

/** On every Studio page (§19): the week on air, and in red whatever stops the next one from starting. */
export async function WeekBanner() {
  let o: WeekOverview;
  try {
    o = await getWeekOverview();
  } catch (error) {
    console.error("[weeks] overview unavailable:", error instanceof Error ? error.message : error);
    return null;
  }
  const next = o.readiness[o.next];
  const blocked = o.planned !== o.next;
  return (
    <section aria-label="Week on air" className="mb-8 grid gap-3">
      {o.special ? (
        <p className="rounded-xl border border-amber/60 bg-amber/10 px-4 py-3 text-sm">
          <span className="font-semibold text-amber">{o.special.emoji} {o.special.label} is on air today.</span> {o.special.wish} Only this special&apos;s lessons,
          station IDs, phrases and quotes play. Week {o.active} is untouched and returns by itself on {o.special.backLabel} at 00:00.
        </p>
      ) : null}
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
        <CalendarRange aria-hidden className="size-4 shrink-0 text-amber" />
        <span className="font-semibold text-amber">{o.special ? `Week ${o.active} of 4 is the active week` : `Week ${o.active} of 4 is on air`}</span>
        <span className="text-muted-foreground">
          {o.pending ? `Week ${o.pending} starts at the next full hour. ` : ""}
          {o.mondayLabel} at 00:00: {blocked ? `Week ${o.planned} plays again` : `Week ${o.planned} starts`}.
        </span>
        <Link href="/studio/weeks" className="ml-auto text-cyan underline-offset-4 hover:underline">
          All weeks
        </Link>
      </p>
      {blocked ? (
        <div role="alert" className="rounded-xl border border-destructive/60 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <p className="flex items-start gap-2 font-semibold">
            <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            {o.autoDaily
              ? `Week ${o.next} is Not Ready, so Week ${o.planned} will play again.`
              : `Auto-program is off, so weeks don't advance and Week ${o.planned} stays.`}
          </p>
          {o.autoDaily ? (
            <ul className="mt-1.5 list-disc pl-10 text-xs">
              {next.blockers.slice(0, 4).map((b) => (
                <li key={b}>{b}</li>
              ))}
              {next.blockers.length > 4 ? <li>and {next.blockers.length - 4} more</li> : null}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
