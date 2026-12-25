// The one backup station of this server (CLAUDE.md §25): used by the listeners' schedule and, when the database is back,
// by the auto days, so what aired meanwhile still counts.
import raw from "@/data/backup/library.json";
import { createBackupStation, type BackupDay, type BackupLibrary } from "@/lib/backup-station";
import { serverEnv } from "@/lib/env";

const library = raw as unknown as BackupLibrary;
let station: ReturnType<typeof createBackupStation> | null = null;

export function backupDay(dayIndex: number): BackupDay | null {
  station ??= createBackupStation(library, serverEnv.station().epochUTCms);
  return station(dayIndex);
}

/** Days that keep the backup's plan to the end, database or not: changing plans on the day would repeat lessons. */
export const isHeldDay = (dayIndex: number) => library.heldDays.includes(dayIndex);
