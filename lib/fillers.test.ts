// FILLERS: ONE AT A TIME, NEVER AT THE SAME CLOCK TIME TWO DAYS RUNNING (permanent invariant, CLAUDE.md §28).
// The real Library: every station ID, phrase and quote of the four weeks and New Year, every lesson with its true length.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import newYear from "@/lib/fixtures/new-year-lengths.json";
import {
  FILLER_MEMORY_KEY, HALF_HOUR_SEC, LEVELS, assignFillers, auditFillers, auditRepeats, buildDay, dayBit, dayFits, fillerKey, isFillerKind, levelAt, validateDay, weekFits, weekdayOf,
  type AssetInfo, type DayWeeks, type Level, type PlannedSlot, type RotationState, type Segment, type SegmentKind, type Week,
} from "@/lib/scheduler";
import { specialOfDay, specialOfTitle } from "@/lib/specials";
import { readImportFiles } from "@/lib/transcript-store";
import { programDay } from "@/lib/weeks";

const EPOCH = Date.UTC(2026, 0, 1, 3);
const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const LIBRARY: AssetInfo[] = (JSON.parse(readFileSync("data/rebuild/library.json", "utf8")) as { assets: AssetInfo[] }).assets.map((a) => ({ ...a, artist: null }));
const cell = (a: { week?: number | null; days?: number; title: string }) => `${a.week}|${a.days}|${letters(a.title)}`;
const known = new Set(LIBRARY.map(cell));
// Lessons uploaded after that list was made: Week 4's last ones and one of Week 1.
for (const { name, file } of readImportFiles()) {
  if (file.special) continue;
  for (const l of file.lessons) {
    const a: AssetInfo = { id: `${name}/${l.pdfTitle}`, kind: "lesson", title: (l.audio ?? l.pdfTitle).replace(/\.mp3$/, ""), artist: null, durationSec: l.audioDurationSec!, weight: 1, level: file.level, days: dayBit(file.weekday), week: (file.week ?? 1) as Week };
    if ((a.week === 4 || name.startsWith("friday-intermediate")) && !known.has(cell(a))) LIBRARY.push(a);
  }
}
for (const [file, durationSec] of Object.entries(newYear)) {
  const kind: SegmentKind = file.startsWith("Station") ? "station_id" : file.startsWith("Phrase") ? "phrase" : file.startsWith("Quote") ? "quote" : "lesson";
  const level = kind === "lesson" || kind === "quote" ? (LEVELS.find((l) => file.toLowerCase().includes(`-${l}-`)) as Level) : null;
  LIBRARY.push({ id: file, kind, title: file.replace(/\.mp3$/, ""), artist: null, durationSec, weight: 1, level, days: dayBit(/DEC31|NewYearsEve/.test(file) ? "thu" : "fri"), week: 2 });
}
const bed = LIBRARY.find((a) => a.kind === "bed")!;
const byId = new Map(LIBRARY.map((a) => [a.id, a]));
const of = (k: SegmentKind) => LIBRARY.filter((a) => a.kind === k && a !== bed);
const weekOf = (d: number): Week => (d < 361 || d >= 382 ? 1 : d < 368 ? 2 : d < 375 ? 3 : 4);
const plan = (d: number, rotation: RotationState, extra: { keep?: PlannedSlot[]; fromSec?: number } = {}) =>
  programDay({ dayIndex: d, epochUTCms: EPOCH, timeCheck: true, lessons: of("lesson"), stationIds: of("station_id"), phrases: of("phrase"), quotes: of("quote"), musicBeds: of("music_bed"), bed, rotation, ...extra }, [{ fromSec: 0, week: weekOf(d) }]);
const build = (d: number, slots: readonly PlannedSlot[]) => buildDay(slots, byId, bed, weekdayOf(d, EPOCH), [{ fromSec: 0, week: weekOf(d) }] as DayWeeks, specialOfDay(d, EPOCH));
const poolOf = (d: number) => {
  const special = specialOfDay(d, EPOCH);
  return LIBRARY.filter((a) => {
    const own = specialOfTitle(a.title);
    if (special?.byHour || (special && a.kind !== "quote")) return own?.id === special.id;
    return own === null && weekFits(a, weekOf(d)) && dayFits(a, weekdayOf(d, EPOCH));
  });
};
const chain = (from: number, to: number) => {
  let rotation: RotationState = {};
  const out = new Map<number, { slots: PlannedSlot[]; day: Segment[]; start: RotationState }>();
  for (let d = from; d <= to; d++) {
    const r = plan(d, rotation);
    out.set(d, { slots: r.slots, day: build(d, r.slots), start: rotation });
    rotation = r.rotation;
  }
  return out;
};
// 24 December to 24 January: both specials, all four weeks, and Week 1 again.
const DAYS = chain(357, 388);

describe("FILLERS (permanent invariant, CLAUDE.md §28)", () => {
  it.each([...DAYS.keys()])("day %i: one filler at a time, kinds alternate, none early, none at yesterday's time, no song", (d) => {
    const { day, slots } = DAYS.get(d)!;
    const r = auditFillers(day, poolOf(d), DAYS.get(d - 1)?.day);
    expect(r).toMatchObject({ inSequence: 0, sameKind: 0, early: 0, sameTime: 0, songs: 0 });
    expect(r.fillers).toBeGreaterThan(75);
    expect(r.longestPauseSec).toBeLessThan(150);
    // Everything else as before: levels, days, weeks, whole lessons, the announcements, no early repeat of a lesson.
    expect(validateDay(day, byId, weekdayOf(d, EPOCH), [{ fromSec: 0, week: weekOf(d) }], specialOfDay(d, EPOCH)).filter((v) => v.kind !== "back-to-back")).toEqual([]);
    for (const x of auditRepeats(slots)) expect(x.early).toBe(0);
    const times = day.filter((s) => s.kind === "time").map((s) => s.startSec);
    expect(times).toHaveLength(48);
    if (!specialOfDay(d, EPOCH)?.byHour) expect(times).toEqual(Array.from({ length: 48 }, (_, i) => i * HALF_HOUR_SEC));
    for (const s of day) if (s.kind !== "bed" && s.kind !== "time") expect(s.durationSec, s.title).toBeCloseTo(byId.get(s.assetId)!.durationSec, 2); // never cut
  });

  it("no clock hour ever has the same filler as the day before, also where Week 1's quotes return as Week 2's copies", () => {
    for (let d = 358; d <= 388; d++) for (let h = 0; h < 24; h++) {
      const at = (n: number) => DAYS.get(n)!.day.filter((s) => isFillerKind(s.kind) && Math.floor(s.startSec / 3600) === h).map(fillerKey);
      const before = at(d - 1);
      expect(at(d).filter((k) => before.includes(k)), `day ${d} ${h}:00`).toEqual([]);
    }
    const quotes = (w: number) => new Set(of("quote").filter((q) => q.week === w && specialOfTitle(q.title) === null).map(fillerKey));
    expect(quotes(1)).toEqual(quotes(2)); // the same 32 quotes: known by their words, not by their file
  });

  it("the owner's case: a Beginner quote heard at 08:55 on Saturday is not in the 08:00 hour on Sunday", () => {
    const beginner = of("quote").filter((q) => q.week === 1 && q.level === "beginner");
    const tutu = beginner.find((q) => /desmond tutu/i.test(q.title))!;
    const at = [0, 4, 8, 12, 16, 20].flatMap((h) => [h * 3600 + 1000, h * 3600 + 2800]);
    for (let seed = 0; seed < 50; seed++) {
      const got = assignFillers(`s${seed}`, beginner, at, [], [{ key: fillerKey(tutu), startSec: 8 * 3600 + 55 * 60 }]);
      expect(got.slice(4, 6)).not.toContain(tutu);
      expect(new Set(got.slice(0, 8)).size).toBe(8);
    }
  });

  it("planning a day again keeps what aired and still follows every rule", () => {
    const { slots, start } = DAYS.get(370)!;
    for (const fromSec of [5 * 3600, 9 * 3600 + 1800, 14 * 3600, 22 * 3600 + 1800]) {
      const again = plan(370, start, { keep: slots, fromSec });
      const early = (x: PlannedSlot[]) => x.filter((s) => s.startSec < fromSec);
      expect(early(again.slots)).toEqual(early(slots));
      expect(auditFillers(build(370, again.slots), poolOf(370), DAYS.get(369)!.day)).toMatchObject({ inSequence: 0, sameKind: 0, sameTime: 0 });
      expect(again.rotation[FILLER_MEMORY_KEY]!.cycle).toBe(370);
    }
  }, 60_000);

  it("is the same for every listener, and quotes stay in their own level's hours", () => {
    const { slots, start, day } = DAYS.get(361)!;
    expect(plan(361, start).slots).toEqual(slots);
    for (const s of day) if (s.kind === "quote") expect(byId.get(s.assetId)!.level).toBe(levelAt(s.startSec));
  });
});
