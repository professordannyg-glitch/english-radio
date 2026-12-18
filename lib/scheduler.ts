// Station scheduler: the ONLY place with scheduling and date math.
// Pure functions: no DB, no network, no Date.now(). The current time is always passed in.

export const DAY_SEC = 86_400;
export const DAY_MS = DAY_SEC * 1000;
const EPS = 1e-6;

export type SegmentKind = "music" | "jingle" | "ad" | "news" | "talk" | "bed";

/** Why a segment differs from the plan. Shown in the studio timeline; listeners never see it. */
export type HealReason = "missing" | "gap" | "shifted" | "trimmed";

export interface AssetInfo {
  id: string;
  kind: SegmentKind;
  title: string;
  artist: string | null;
  durationSec: number;
  /** Rotation weight 0–2. 0 = never auto-programmed. */
  weight: number;
}

/** A planned item in a template or override (positions in seconds from station midnight). */
export interface PlannedSlot {
  id: string;
  kind: SegmentKind;
  assetId: string | null;
  startSec: number;
  durationSec: number;
}

/** A resolved, airable item. A day is a contiguous list covering exactly [0, DAY_SEC). */
export interface Segment {
  id: string;
  kind: SegmentKind;
  assetId: string;
  title: string;
  artist: string | null;
  startSec: number;
  endSec: number;
  durationSec: number;
  /** Beds loop their asset to fill the segment. */
  loop: boolean;
  healed: HealReason | null;
}

// ---------------------------------------------------------------------------
// 1. Day clock
// ---------------------------------------------------------------------------

export interface DayClock {
  dayIndex: number;
  /** 0 <= secondsOfDay < DAY_SEC */
  secondsOfDay: number;
}

export function dayClock(nowUTCms: number, epochUTCms: number): DayClock {
  const elapsedMs = nowUTCms - epochUTCms;
  const dayIndex = Math.floor(elapsedMs / DAY_MS);
  return { dayIndex, secondsOfDay: (elapsedMs - dayIndex * DAY_MS) / 1000 };
}

export function dayStartUTCms(dayIndex: number, epochUTCms: number): number {
  return epochUTCms + dayIndex * DAY_MS;
}

/** Binary search: index of the segment with startSec <= sec < endSec, or -1. */
export function findSegmentIndex(day: readonly Segment[], secondsOfDay: number): number {
  let lo = 0;
  let hi = day.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const seg = day[mid]!;
    if (secondsOfDay < seg.startSec) hi = mid - 1;
    else if (secondsOfDay >= seg.endSec) lo = mid + 1;
    else return mid;
  }
  return -1;
}

export interface StationState {
  dayIndex: number;
  secondsOfDay: number;
  current: Segment;
  /** Seconds into the current segment. */
  seekOffsetSec: number;
  /** Seconds into the audio file (differs from seekOffsetSec for looping beds). */
  audioOffsetSec: number;
  remainingSec: number;
  /** Following segment; at the end of the day, the next day's first segment. */
  next: Segment | null;
}

export function stationState(
  clock: DayClock,
  day: readonly Segment[],
  nextDayFirst: Segment | null,
  assetDurations: ReadonlyMap<string, number>,
): StationState {
  const i = findSegmentIndex(day, clock.secondsOfDay);
  if (i < 0) throw new Error("Day does not cover secondsOfDay: run buildDay() first");
  const current = day[i]!;
  const seekOffsetSec = clock.secondsOfDay - current.startSec;
  return {
    dayIndex: clock.dayIndex,
    secondsOfDay: clock.secondsOfDay,
    current,
    seekOffsetSec,
    audioOffsetSec: audioOffsetSec(current, seekOffsetSec, assetDurations.get(current.assetId) ?? current.durationSec),
    remainingSec: current.endSec - clock.secondsOfDay,
    next: day[i + 1] ?? nextDayFirst,
  };
}

/** Where to seek the audio element: looping beds wrap around their file length. */
export function audioOffsetSec(seg: Segment, seekOffsetSec: number, assetDurationSec: number): number {
  if (seg.loop && assetDurationSec > 0) return seekOffsetSec % assetDurationSec;
  return seekOffsetSec;
}

// ---------------------------------------------------------------------------
// 2. Building and healing a day
// ---------------------------------------------------------------------------

/** A today-only override replaces the whole template for that day. */
export function resolveDaySlots(
  templateSlots: readonly PlannedSlot[],
  overrideSlots: readonly PlannedSlot[] | null,
): readonly PlannedSlot[] {
  return overrideSlots ?? templateSlots;
}

/**
 * Turns planned slots into an airable day with no gaps.
 * - Missing asset: the slot plays the station bed for its planned duration.
 * - Real asset: plays its real (probed) duration, so drift is absorbed here.
 * - Starts stay anchored: a hole before a slot is filled with bed; an item that
 *   runs long pushes the following items later ("shifted").
 * - Anything past midnight is trimmed or dropped; the end of the day is padded with bed.
 */
export function buildDay(
  slots: readonly PlannedSlot[],
  assets: ReadonlyMap<string, AssetInfo>,
  bed: AssetInfo,
): Segment[] {
  const sorted = [...slots].sort((a, b) => a.startSec - b.startSec);
  const day: Segment[] = [];
  let cursor = 0;

  const push = (seg: Omit<Segment, "endSec" | "durationSec">, durationSec: number) => {
    const end = Math.min(DAY_SEC, seg.startSec + durationSec);
    if (end - seg.startSec <= EPS) return;
    const trimmed = end < seg.startSec + durationSec - EPS;
    day.push({
      ...seg,
      endSec: end,
      durationSec: end - seg.startSec,
      healed: trimmed ? "trimmed" : seg.healed,
    });
    cursor = end;
  };
  const bedSegment = (id: string, startSec: number, healed: HealReason | null) => ({
    id,
    kind: "bed" as const,
    assetId: bed.id,
    title: bed.title,
    artist: null,
    startSec,
    loop: true,
    healed,
  });

  for (const slot of sorted) {
    if (cursor >= DAY_SEC - EPS) break;
    const plannedStart = Math.max(0, slot.startSec);
    if (plannedStart > cursor + EPS) push(bedSegment(`gap-${cursor}`, cursor, "gap"), plannedStart - cursor);
    const start = cursor;
    const shifted = start > plannedStart + EPS;
    const asset = slot.assetId ? assets.get(slot.assetId) : undefined;

    if (!asset) {
      push(bedSegment(slot.id, start, "missing"), slot.durationSec);
    } else if (slot.kind === "bed") {
      push(
        { id: slot.id, kind: "bed", assetId: asset.id, title: asset.title, artist: null, startSec: start, loop: true, healed: shifted ? "shifted" : null },
        slot.durationSec,
      );
    } else {
      push(
        {
          id: slot.id,
          kind: slot.kind,
          assetId: asset.id,
          title: asset.title,
          artist: asset.artist,
          startSec: start,
          loop: false,
          healed: shifted ? "shifted" : null,
        },
        asset.durationSec,
      );
    }
  }
  if (cursor < DAY_SEC - EPS) push(bedSegment(`gap-${cursor}`, cursor, "gap"), DAY_SEC - cursor);
  assertContiguous(day);
  return day;
}

/** The healing invariant: starts at 0, no gaps or overlaps, ends at DAY_SEC. */
export function assertContiguous(day: readonly Segment[]): void {
  if (day.length === 0) throw new Error("Day is empty");
  if (Math.abs(day[0]!.startSec) > EPS) throw new Error("Day must start at 0");
  for (let i = 1; i < day.length; i++) {
    if (Math.abs(day[i]!.startSec - day[i - 1]!.endSec) > EPS) {
      throw new Error(`Discontinuity at ${day[i - 1]!.endSec}s`);
    }
  }
  if (Math.abs(day[day.length - 1]!.endSec - DAY_SEC) > EPS) throw new Error("Day must end at 86400s");
}

// ---------------------------------------------------------------------------
// 3. Seek rules
// ---------------------------------------------------------------------------

/** Forward seeking is never allowed unless ALLOW_SEEK_FORWARD is true. */
export function canSeek(targetSecOfDay: number, nowSecOfDay: number, allowSeekForward = false): boolean {
  if (targetSecOfDay < 0) return false;
  return allowSeekForward || targetSecOfDay <= nowSecOfDay;
}

export type PlaybackTarget =
  | { mode: "live" }
  | { mode: "catchup"; segment: Segment; offsetSec: number; secondsOfDay: number };

/** Catch-up into today's aired items. Reaching or passing live snaps back to live. */
export function resolvePlayback(
  day: readonly Segment[],
  targetSecOfDay: number,
  nowSecOfDay: number,
): PlaybackTarget {
  if (targetSecOfDay < 0 || targetSecOfDay >= nowSecOfDay - EPS) return { mode: "live" };
  const i = findSegmentIndex(day, targetSecOfDay);
  if (i < 0) return { mode: "live" };
  const segment = day[i]!;
  return { mode: "catchup", segment, offsetSec: targetSecOfDay - segment.startSec, secondsOfDay: targetSecOfDay };
}

// ---------------------------------------------------------------------------
// 4. Auto-programming and repeat rules (library over 24 h)
// ---------------------------------------------------------------------------

export const ARTIST_WINDOW_SEC = 3600;
export const LOW_WEIGHT = 0.5;
export const TRACKS_PER_JINGLE = 4;
export const NEWS_MINUTE = 0;
export const AD_MINUTES = [15, 45] as const;

/** Relaxation order when rules cannot be met: track repeats first, then the artist window shrinks. */
const RELAXATION = [
  { allowRepeat: false, artistWindowSec: 3600 },
  { allowRepeat: true, artistWindowSec: 3600 },
  { allowRepeat: true, artistWindowSec: 2700 },
  { allowRepeat: true, artistWindowSec: 1800 },
  { allowRepeat: true, artistWindowSec: 0 },
] as const;

/** Deterministic PRNG (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: readonly T[], rand: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Rotates a pool in shuffled order; nothing repeats until the pool is used up, and never back to back. */
export class RotationPool {
  private order: AssetInfo[] = [];
  private index = 0;
  private last: AssetInfo | null = null;
  constructor(
    private readonly items: readonly AssetInfo[],
    private readonly rand: () => number,
  ) {}

  get size(): number {
    return this.items.length;
  }

  private refill(): void {
    this.order = shuffled(this.items, this.rand);
    if (this.order.length > 1 && this.order[0] === this.last) {
      [this.order[0], this.order[1]] = [this.order[1]!, this.order[0]!];
    }
    this.index = 0;
  }

  /** Next item in rotation that is at most maxSec long, or null. */
  next(maxSec = Infinity): AssetInfo | null {
    if (this.items.length === 0) return null;
    if (this.index >= this.order.length) this.refill();
    for (let i = this.index; i < this.order.length; i++) {
      const item = this.order[i]!;
      if (item.durationSec <= maxSec + EPS) {
        [this.order[this.index], this.order[i]] = [item, this.order[this.index]!];
        this.index++;
        this.last = item;
        return item;
      }
    }
    return null;
  }
}

export interface AutoProgramInput {
  dayIndex: number;
  music: readonly AssetInfo[];
  jingles: readonly AssetInfo[];
  ads: readonly AssetInfo[];
  news: readonly AssetInfo[];
  bed: AssetInfo;
}

/**
 * Programs a whole day: news at :00, ads at :15 and :45, music in between with a
 * jingle after every 4 tracks. Each window closes with a jingle (if one fits) or
 * the station bed, so the result never has a gap. Same dayIndex → same day.
 */
export function autoProgramDay(input: AutoProgramInput): PlannedSlot[] {
  const rand = seededRandom(0x5741_5645 ^ Math.imul(input.dayIndex + 1, 2654435761));
  const jingles = new RotationPool(input.jingles, rand);
  const ads = new RotationPool(input.ads, rand);
  const news = new RotationPool(input.news, rand);
  const music = input.music.filter((t) => t.weight > 0 && t.durationSec > 0);

  const slots: PlannedSlot[] = [];
  const playedTracks = new Set<string>();
  const lastArtistStart = new Map<string, number>();
  let cursor = 0;
  let tracksSinceJingle = 0;

  const place = (asset: AssetInfo, durationSec = asset.durationSec) => {
    slots.push({ id: `auto-${input.dayIndex}-${slots.length}`, kind: asset.kind, assetId: asset.id, startSec: cursor, durationSec });
    cursor += durationSec;
  };
  const artistKey = (t: AssetInfo) => t.artist?.trim().toLowerCase() || `track:${t.id}`;

  const pickTrack = (maxSec: number): AssetInfo | null => {
    for (const level of RELAXATION) {
      const eligible = music.filter((t) => {
        if (t.durationSec > maxSec + EPS) return false;
        if (!level.allowRepeat && playedTracks.has(t.id)) return false;
        const last = lastArtistStart.get(artistKey(t));
        return last === undefined || cursor - last >= level.artistWindowSec;
      });
      if (eligible.length === 0) continue;
      const high = eligible.filter((t) => t.weight >= LOW_WEIGHT);
      const tier = high.length > 0 ? high : eligible; // low weight only when high is blocked
      let r = rand() * tier.reduce((sum, t) => sum + t.weight, 0);
      for (const t of tier) {
        r -= t.weight;
        if (r <= 0) return t;
      }
      return tier[tier.length - 1]!;
    }
    return null;
  };

  const fillUntil = (endSec: number) => {
    while (endSec - cursor > EPS) {
      const remaining = endSec - cursor;
      if (tracksSinceJingle >= TRACKS_PER_JINGLE) {
        const jingle = jingles.next(remaining);
        if (jingle) {
          place(jingle);
          tracksSinceJingle = 0;
          continue;
        }
      }
      const track = pickTrack(remaining);
      if (track) {
        lastArtistStart.set(artistKey(track), cursor);
        playedTracks.add(track.id);
        place(track);
        tracksSinceJingle++;
        continue;
      }
      const closer = jingles.next(remaining);
      if (closer) {
        place(closer);
        tracksSinceJingle = 0;
        continue;
      }
      place(input.bed, remaining);
    }
  };

  const anchors: { atSec: number; pool: RotationPool }[] = [];
  for (let h = 0; h < 24; h++) {
    anchors.push({ atSec: h * 3600 + NEWS_MINUTE * 60, pool: news });
    for (const m of AD_MINUTES) anchors.push({ atSec: h * 3600 + m * 60, pool: ads });
  }
  anchors.sort((a, b) => a.atSec - b.atSec);

  for (const anchor of anchors) {
    if (anchor.atSec > cursor) fillUntil(anchor.atSec);
    const item = anchor.pool.next(DAY_SEC - cursor);
    if (item) place(item, Math.min(item.durationSec, DAY_SEC - cursor));
  }
  fillUntil(DAY_SEC);
  return slots;
}

export interface DayViolation {
  kind: "discontinuity" | "artist-spacing";
  atSec: number;
  detail: string;
}

/** Checks a built day against the healing invariant and the artist-spacing rule. */
export function validateDay(day: readonly Segment[], artistWindowSec = ARTIST_WINDOW_SEC): DayViolation[] {
  const violations: DayViolation[] = [];
  try {
    assertContiguous(day);
  } catch (e) {
    violations.push({ kind: "discontinuity", atSec: 0, detail: e instanceof Error ? e.message : String(e) });
  }
  const last = new Map<string, number>();
  for (const seg of day) {
    if (seg.kind !== "music") continue;
    const key = seg.artist?.trim().toLowerCase() || `track:${seg.assetId}`;
    const prev = last.get(key);
    if (prev !== undefined && seg.startSec - prev < artistWindowSec - EPS) {
      violations.push({ kind: "artist-spacing", atSec: seg.startSec, detail: `${seg.artist ?? seg.title} again after ${Math.round(seg.startSec - prev)}s` });
    }
    last.set(key, seg.startSec);
  }
  return violations;
}

// ---------------------------------------------------------------------------
// 5. Learning levels: one level per hour, cycling every 4 hours (24 % 4 === 0, so days line up)
// ---------------------------------------------------------------------------

export const LEVELS = ["beginner", "elementary", "intermediate", "advanced"] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_LABELS: Record<Level, string> = {
  beginner: "Beginner",
  elementary: "Elementary",
  intermediate: "Intermediate",
  advanced: "Advanced",
};

export function levelAt(secondsOfDay: number): Level {
  const hour = Math.floor(Math.min(Math.max(secondsOfDay, 0), DAY_SEC - 1) / 3600);
  return LEVELS[hour % LEVELS.length]!;
}

/** Seconds of day when the next hour (and therefore the next level) starts; DAY_SEC at the last hour. */
export function nextLevelStartSec(secondsOfDay: number): number {
  return Math.min(DAY_SEC, (Math.floor(secondsOfDay / 3600) + 1) * 3600);
}

export interface HourSlot {
  startUTCms: number;
  level: Level;
  isNow: boolean;
}

/** The current hour and the following ones, as absolute instants (render them in any time zone). */
export function upcomingHours(clock: DayClock, epochUTCms: number, count = 24): HourSlot[] {
  const currentHourStart = dayStartUTCms(clock.dayIndex, epochUTCms) + Math.floor(clock.secondsOfDay / 3600) * 3_600_000;
  return Array.from({ length: count }, (_, i) => {
    const startUTCms = currentHourStart + i * 3_600_000;
    const c = dayClock(startUTCms, epochUTCms);
    return { startUTCms, level: levelAt(c.secondsOfDay), isNow: i === 0 };
  });
}

/** "14:00" in the listener's own zone (timeZone undefined = the device zone). */
export function formatLocalTime(utcMs: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(utcMs);
}

// ---------------------------------------------------------------------------
// 6. Time labels (rendered in the station time zone, never in components)
// ---------------------------------------------------------------------------

/** "14:05" — wall-clock time in the station zone for a point in a station day. */
export function formatStationTime(
  dayIndex: number,
  secondsOfDay: number,
  epochUTCms: number,
  timeZone: string,
  withSeconds = false,
): string {
  const utcMs = dayStartUTCms(dayIndex, epochUTCms) + Math.floor(secondsOfDay) * 1000;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hourCycle: "h23",
  }).format(utcMs);
}

/** "Fri 18 Dec" — the station day's date in the station zone. */
export function formatStationDate(dayIndex: number, epochUTCms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" })
    .format(dayStartUTCms(dayIndex, epochUTCms) + DAY_MS / 2)
    .replace(",", "");
}

/** "14:05:30" — a template position (seconds from station midnight) as a clock reading. */
export function formatClock(secondsOfDay: number): string {
  const s = Math.min(DAY_SEC, Math.max(0, Math.floor(secondsOfDay)));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** "33 h 20 min" or "12 min" — a total amount of audio. */
export function formatHours(totalSec: number): string {
  if (totalSec > 0 && totalSec < 59.5) return `${Math.max(1, Math.round(totalSec))} s`;
  const min = Math.max(0, Math.round(totalSec / 60));
  const h = Math.floor(min / 60);
  return h > 0 ? `${h} h ${min % 60} min` : `${min} min`;
}

/** "3:25" or "1:02:03" — a length of time. */
export function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
