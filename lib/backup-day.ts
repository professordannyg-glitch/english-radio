// The one backup station of this server (CLAUDE.md §25): used by the listeners' schedule and, when the database is back,
// by the auto days, so what aired meanwhile still counts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import raw from "@/data/backup/library.json";
import { createBackupStation, type BackupDay, type BackupLibrary } from "@/lib/backup-station";
import { backupTranscriptOf, type BackupTranscript } from "@/lib/backup-transcripts";
import { serverEnv } from "@/lib/env";

const library = raw as unknown as BackupLibrary;
let station: ReturnType<typeof createBackupStation> | null = null;

export function backupDay(dayIndex: number): BackupDay | null {
  station ??= createBackupStation(library, serverEnv.station().epochUTCms);
  return station(dayIndex);
}

/** A script that isn't in data/transcripts (the owner imported or edited it): the last deploy saved it (scripts/refresh-backup.ts). */
function ownScript(assetId: string): BackupTranscript | null {
  if (!/^[0-9a-f-]{36}$/i.test(assetId)) return null;
  try {
    return JSON.parse(readFileSync(join(process.cwd(), "data/backup/transcripts", `${assetId}.json`), "utf8")) as BackupTranscript;
  } catch {
    return null;
  }
}

const scripts = new Map<string, BackupTranscript | null>();

/** A backup lesson's transcript; null when it has none or its file can't be read (then it is only hidden). */
export function backupTranscript(assetId: string): BackupTranscript | null {
  const known = scripts.get(assetId);
  if (known !== undefined) return known;
  let found: BackupTranscript | null = null;
  try {
    found = ownScript(assetId);
    const asset = found ? undefined : library.assets.find((a) => a.id === assetId);
    if (asset) found = backupTranscriptOf(asset);
  } catch (error) {
    console.error("[transcripts] the backup copy could not be read:", error instanceof Error ? error.message : error);
  }
  scripts.set(assetId, found);
  return found;
}

/** Days that keep the backup's plan to the end, database or not: changing plans on the day would repeat lessons. */
export const isHeldDay = (dayIndex: number) => library.heldDays.includes(dayIndex);
