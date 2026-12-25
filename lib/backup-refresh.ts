// Renews the station's backup library (§25) from the database during a deploy, so it also knows new uploads, the owner's
// own transcripts and the weeks as they really went (CLAUDE.md §26). Pure: the script does the reading and writing.
import type { BackupAsset, BackupLibrary } from "./backup-station.ts";
import { DAY_SEC, type PlannedSlot } from "./scheduler.ts";
import { missingMondays, type WeekChange, type WeekReadiness } from "./weeks.ts";

/** How far ahead the backup must know the weeks. */
const AHEAD_DAYS = 60;

export function refreshedBackup(input: {
  old: BackupLibrary;
  assets: readonly BackupAsset[];
  bedId: string;
  changes: readonly WeekChange[];
  readinessOf: (week: WeekChange["week"]) => Pick<WeekReadiness, "ready" | "blockers">;
  autoDaily: boolean;
  today: number;
  epochUTCms: number;
  /** Days already planned in the database (today, tomorrow): the backup continues exactly these. */
  planned: ReadonlyMap<number, PlannedSlot[]>;
}): BackupLibrary {
  const { old, today } = input;
  // Audio without a week never airs; the Christmas songs stay out (§22).
  const assets = input.assets.filter((a) => a.id === input.bedId || (a.week !== null && a.week !== undefined && a.kind !== "music_bed" && a.kind !== "promo"));
  const lessons = (list: readonly BackupAsset[]) => list.filter((a) => a.kind === "lesson").length;
  if (!assets.some((a) => a.id === input.bedId)) throw new Error("the station bed is missing");
  if (lessons(assets) === 0) throw new Error("the Library has no lessons");
  // While a held day (§25) is still to come, its plan stays, and so does everything the plan names.
  const held = old.heldDays.filter((d) => d >= today);
  const aired: BackupLibrary["aired"] = held.length ? { ...old.aired } : {};
  if (held.length) {
    const have = new Set(assets.map((a) => a.id));
    const named = new Set(Object.values(aired).flatMap((d) => d.slots.map((s) => s.assetId)));
    assets.push(...old.assets.filter((a) => named.has(a.id) && !have.has(a.id)));
  }
  for (const [day, slots] of input.planned) if (!held.includes(day) && day >= today && slots.length) aired[String(day)] = { untilSec: DAY_SEC, slots };
  const known = input.changes.filter((c) => c.dayIndex <= today || c.source === "manual");
  const weeks = [...known, ...missingMondays(known, today + AHEAD_DAYS, input.epochUTCms, input.readinessOf, input.autoDaily)].sort((a, b) => a.dayIndex - b.dayIndex || a.fromSec - b.fromSec);
  return { firstDay: held.length ? old.firstDay : today, heldDays: held, bedId: input.bedId, weeks, aired, assets };
}
