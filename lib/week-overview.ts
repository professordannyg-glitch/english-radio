// What the Studio shows about the weeks (CLAUDE.md §19): now, next Monday, and every week's readiness. Server only.
import { cache } from "react";
import { autoDailyEnabled } from "@/lib/auto-days";
import { serverEnv } from "@/lib/env";
import { DAY_SEC, dayClock, formatStationDate, type Week } from "@/lib/scheduler";
import { ensureWeekChanges, loadReadiness } from "@/lib/week-state";
import { changeAt, decideMonday, nextMonday, nextWeek, weekAt, type WeekReadiness } from "@/lib/weeks";

export interface WeekOverview {
  active: Week;
  /** Why the active week is on air (e.g. it repeats because the next one wasn't ready). */
  heldReason: string | null;
  /** A manual change waiting for the next full hour. */
  pending: Week | null;
  next: Week;
  mondayLabel: string;
  /** What will really play next Monday, as things stand now. */
  planned: Week;
  readiness: Record<Week, WeekReadiness>;
  autoDaily: boolean;
}

/** Shared by the banner and the page within one request. */
export const getWeekOverview = cache(async (): Promise<WeekOverview> => {
  const { epochUTCms, timeZone } = serverEnv.station();
  const clock = dayClock(Date.now(), epochUTCms);
  const [changes, readiness, autoDaily] = await Promise.all([ensureWeekChanges(clock.dayIndex), loadReadiness(), autoDailyEnabled()]);
  const active = weekAt(changes, clock.dayIndex, clock.secondsOfDay);
  const monday = nextMonday(clock.dayIndex, epochUTCms);
  const manual = changes.find((c) => c.source === "manual" && (c.dayIndex > clock.dayIndex || (c.dayIndex === clock.dayIndex && c.fromSec > clock.secondsOfDay)));
  const before = weekAt(changes, monday - 1, DAY_SEC);
  const chosen = changes.find((c) => c.dayIndex === monday && c.fromSec === 0 && c.source === "manual");
  const now = changeAt(changes, clock.dayIndex, clock.secondsOfDay);
  return {
    active,
    heldReason: now?.source === "held" ? (now.reason ?? null) : null,
    pending: manual?.week ?? null,
    next: nextWeek(before),
    mondayLabel: formatStationDate(monday, epochUTCms, timeZone),
    planned: chosen?.week ?? decideMonday(before, readiness[nextWeek(before)], autoDaily).week,
    readiness,
    autoDaily,
  };
});
