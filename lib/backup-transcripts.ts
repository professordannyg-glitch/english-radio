// Live transcripts while the database refuses requests (CLAUDE.md §25): the same prepared scripts, read from
// data/transcripts instead of the database. Server only; listeners still get only the lines around the live moment (§18.4).
import type { BackupAsset } from "./backup-station.ts";
import { WEEKDAYS, dayFits } from "./scheduler.ts";
import { specialOfTitle } from "./specials.ts";
import { transcriptVersion, type TranscriptLine } from "./transcript.ts";
import { importedTranscript } from "./transcript-import.ts";
import { readImportFiles, type NamedImportFile } from "./transcript-store.ts";

export interface BackupTranscript {
  version: string;
  lines: TranscriptLine[];
  estimatedLines: number;
}

/** The prepared script of a backup lesson: same MP3 name, level, and week and weekday (or special). Null when there is none. */
export function backupTranscriptOf(asset: BackupAsset, read: typeof readImportFiles = readImportFiles): BackupTranscript | null {
  if (asset.kind !== "lesson" || !asset.level) return null;
  const special = specialOfTitle(asset.title);
  const files: NamedImportFile[] = special
    ? read({ week: 0, level: asset.level }).filter((f) => f.file.special === special.id)
    : read({ week: asset.week ?? undefined, level: asset.level, days: WEEKDAYS.filter((d) => dayFits(asset, d)) }).filter((f) => !f.file.special);
  for (const { file } of files) {
    const lesson = file.lessons.find((l) => l.audio?.replace(/\.mp3$/i, "").toLowerCase() === asset.title.toLowerCase());
    if (!lesson) continue;
    const t = importedTranscript(file, lesson, asset.durationSec);
    return t.ok ? { version: transcriptVersion(t.lines), lines: t.lines, estimatedLines: t.estimated } : null;
  }
  return null;
}
