// Pure helpers for the 24 h timeline builder. Positions are seconds from station midnight.
import { DAY_SEC, LEVEL_LABELS, formatClock, isLoopingKind, levelAt, levelFits, type Level, type PlannedSlot, type SegmentKind } from "@/lib/scheduler";

export const SNAP_SEC = 5;
export const MAX_SLOTS = 5000;
const EPS = 1e-6;
const KINDS: readonly SegmentKind[] = ["lesson", "station_id", "phrase", "promo", "music_bed", "bed", "time", "quote"];

export function snapSec(sec: number): number {
  const snapped = Math.round(sec / SNAP_SEC) * SNAP_SEC;
  return Math.min(Math.max(0, snapped), DAY_SEC - SNAP_SEC);
}

export function sortSlots(slots: readonly PlannedSlot[]): PlannedSlot[] {
  return [...slots].sort((a, b) => a.startSec - b.startSec || a.id.localeCompare(b.id));
}

export function placeAsset(
  slots: readonly PlannedSlot[],
  asset: { id: string; kind: SegmentKind; durationSec: number },
  atSec: number,
  newId: string,
): PlannedSlot[] {
  const startSec = snapSec(atSec);
  const durationSec = Math.min(asset.durationSec, DAY_SEC - startSec);
  return sortSlots([...slots, { id: newId, kind: asset.kind, assetId: asset.id, startSec, durationSec }]);
}

export function moveSlot(slots: readonly PlannedSlot[], id: string, startSec: number): PlannedSlot[] {
  return sortSlots(
    slots.map((s) => {
      if (s.id !== id) return s;
      const start = snapSec(startSec);
      return { ...s, startSec: start, durationSec: Math.min(s.durationSec, DAY_SEC - start) };
    }),
  );
}

export function removeSlot(slots: readonly PlannedSlot[], id: string): PlannedSlot[] {
  return slots.filter((s) => s.id !== id);
}

export interface TimelineGap {
  startSec: number;
  endSec: number;
}

/** Uncovered stretches of the day. These air the station bed and show as red blocks. */
export function findGaps(slots: readonly PlannedSlot[]): TimelineGap[] {
  const gaps: TimelineGap[] = [];
  let coveredTo = 0;
  for (const s of sortSlots(slots)) {
    if (s.startSec > coveredTo + EPS) gaps.push({ startSec: coveredTo, endSec: Math.min(s.startSec, DAY_SEC) });
    coveredTo = Math.max(coveredTo, s.startSec + s.durationSec);
    if (coveredTo >= DAY_SEC) break;
  }
  if (coveredTo < DAY_SEC - EPS) gaps.push({ startSec: coveredTo, endSec: DAY_SEC });
  return gaps;
}

/** Ids of slots that start before the previous ones end. On air they are pushed later. */
export function findOverlaps(slots: readonly PlannedSlot[]): Set<string> {
  const ids = new Set<string>();
  let coveredTo = 0;
  for (const s of sortSlots(slots)) {
    if (s.startSec < coveredTo - EPS) ids.add(s.id);
    coveredTo = Math.max(coveredTo, s.startSec + s.durationSec);
  }
  return ids;
}

export function totalGapSec(gaps: readonly TimelineGap[]): number {
  return gaps.reduce((sum, g) => sum + (g.endSec - g.startSec), 0);
}

export interface KnownAsset {
  kind: SegmentKind;
  durationSec: number;
  level: Level | null;
}

/**
 * Slots whose audio breaks strict level matching: a lesson or phrase in an hour of another level,
 * untagged, or spilling into the next hour. Shown red in the studio, refused on save, and deleted
 * from saved days when the Library changes (see purgeLevelMismatches).
 */
export function findLevelErrors(slots: readonly PlannedSlot[], assets: ReadonlyMap<string, KnownAsset>): Set<string> {
  const ids = new Set<string>();
  for (const s of slots) {
    const a = s.assetId ? assets.get(s.assetId) : undefined;
    if (!a) continue;
    const duration = isLoopingKind(a.kind) ? s.durationSec : a.durationSec;
    if (!levelFits(a, s.startSec, duration)) ids.add(s.id);
  }
  return ids;
}

/** One line for the owner: why a slot is red. */
export function levelErrorMessage(slot: PlannedSlot, asset: KnownAsset | undefined): string {
  const hourLevel = LEVEL_LABELS[levelAt(slot.startSec)];
  if (!asset) return "";
  if (asset.level === null) return `At ${formatClock(slot.startSec)}: this audio has no level, so it can't air. Give it a level in the Library.`;
  if (asset.level !== levelAt(slot.startSec)) {
    return `At ${formatClock(slot.startSec)}: ${LEVEL_LABELS[asset.level]} audio in a ${hourLevel} hour.`;
  }
  return `At ${formatClock(slot.startSec)}: it runs past the end of the ${hourLevel} hour.`;
}

/**
 * Server-side check of slots sent by the browser. Kind and length come from the database,
 * not the client; only beds keep a client length (they loop). Missing assets stay null (healed to bed).
 */
export function sanitizeSlots(
  raw: unknown,
  assets: ReadonlyMap<string, KnownAsset>,
): { ok: true; slots: PlannedSlot[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: "The timeline data is not a list." };
  if (raw.length > MAX_SLOTS) return { ok: false, error: `A day can hold at most ${MAX_SLOTS} items.` };
  const out: PlannedSlot[] = [];
  for (const [i, item] of raw.entries()) {
    if (typeof item !== "object" || item === null) return { ok: false, error: `Item ${i + 1} is not valid.` };
    const r = item as Record<string, unknown>;
    const startSec = Number(r.startSec);
    if (!Number.isFinite(startSec) || startSec < 0 || startSec >= DAY_SEC) {
      return { ok: false, error: `Item ${i + 1} starts outside the day.` };
    }
    const assetId = typeof r.assetId === "string" ? r.assetId : null;
    const known = assetId ? assets.get(assetId) : undefined;
    if (assetId && !known) return { ok: false, error: `Item ${i + 1} uses audio that is no longer in the library.` };
    const clientKind = KINDS.includes(r.kind as SegmentKind) ? (r.kind as SegmentKind) : "bed";
    const kind = known?.kind ?? clientKind;
    const clientDuration = Number(r.durationSec);
    const durationSec = known && !isLoopingKind(kind) ? known.durationSec : clientDuration;
    if (!Number.isFinite(durationSec) || durationSec <= 0) return { ok: false, error: `Item ${i + 1} has no length.` };
    out.push({
      id: typeof r.id === "string" && r.id.length <= 100 ? r.id : `slot-${i}`,
      kind,
      assetId: known ? assetId : null,
      startSec: Math.round(startSec * 1000) / 1000,
      durationSec: Math.round(Math.min(durationSec, DAY_SEC - startSec) * 1000) / 1000,
    });
  }
  const levelErrors = findLevelErrors(out, assets);
  if (levelErrors.size > 0) {
    const first = out.find((s) => levelErrors.has(s.id))!;
    return {
      ok: false,
      error: `${levelErrors.size} item${levelErrors.size === 1 ? "" : "s"} don't match the hour's level (shown in red). ${levelErrorMessage(first, assets.get(first.assetId!))} Fix them or run Auto-program, then save.`,
    };
  }
  return { ok: true, slots: sortSlots(out) };
}
