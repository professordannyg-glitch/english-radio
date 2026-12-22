import { describe, expect, it } from "vitest";
import {
  ALL_DAYS,
  DAY_SEC,
  LEVELS,
  WEEKDAYS,
  WEEKS,
  buildDay,
  dayBit,
  levelAt,
  validateDay,
  weekAtSec,
  weekFits,
  weekdayOf,
  type AssetInfo,
  type Level,
  type RotationState,
  type Week,
  type Weekday,
} from "@/lib/scheduler";
import {
  changeAt,
  decideMonday,
  isMonday,
  manualSwitch,
  missingMondays,
  nextMonday,
  nextWeek,
  programDay,
  weekAt,
  weekReadiness,
  weeksOfDay,
  type TranscriptFacts,
  type WeekChange,
} from "@/lib/weeks";
import { nameMismatch, parseWeek, parseWeekFilter } from "@/lib/library";
import { matchLessons, type ImportFile, type LibraryLesson } from "@/lib/transcript-import";

// CLAUDE.md §19. 2026-01-01 00:00 in Sao Paulo; station day 354 = Monday 21 Dec 2026, as on the live station.
const EPOCH = Date.UTC(2026, 0, 1, 3, 0, 0);
const MON = 354;
const START: WeekChange = { dayIndex: MON, fromSec: 0, week: 1, source: "start" };
const READY = { ready: true, blockers: [] as string[] };
const allReady = () => READY;

const bed: AssetInfo = { id: "bed", kind: "bed", title: "Bed", artist: null, durationSec: 60, weight: 0, level: null };
const make = (id: string, kind: AssetInfo["kind"], week: Week | null, level: Level | null, days: number, durationSec: number): AssetInfo => ({
  id, kind, title: id, artist: null, durationSec, weight: 1, level, days, week,
});
/** A full week as the owner uploads it: 15 lessons per day and level, station IDs, phrases and a music bed. */
function fullWeek(week: Week, perCell = 15, lessonSec = 730): AssetInfo[] {
  const out: AssetInfo[] = [];
  for (const d of WEEKDAYS) for (const l of LEVELS) for (let i = 0; i < perCell; i++) out.push(make(`w${week}-${d}-${l}-${i}`, "lesson", week, l, dayBit(d), lessonSec + i));
  for (let i = 0; i < 5; i++) {
    out.push(make(`w${week}-id${i}`, "station_id", week, null, ALL_DAYS, 10 + i));
    out.push(make(`w${week}-ph${i}`, "phrase", week, null, ALL_DAYS, 30 + i));
  }
  out.push(make(`w${week}-music`, "music_bed", week, null, ALL_DAYS, 90));
  return out;
}
const exactFor = (assets: AssetInfo[], facts: TranscriptFacts = { portuguese: true, proven: true }) =>
  new Map(assets.filter((a) => a.kind === "lesson").map((a) => [a.id, facts]));
const byKind = (assets: AssetInfo[]) => ({
  epochUTCms: EPOCH,
  bed,
  lessons: assets.filter((a) => a.kind === "lesson"),
  stationIds: assets.filter((a) => a.kind === "station_id"),
  phrases: assets.filter((a) => a.kind === "phrase"),
  musicBeds: assets.filter((a) => a.kind === "music_bed"),
});
const lookup = (assets: AssetInfo[]) => new Map([bed, ...assets].map((a) => [a.id, a]));

describe("FOUR WEEKS: rotation (permanent invariant, CLAUDE.md §19)", () => {
  it("goes 1 → 2 → 3 → 4 → 1", () => {
    expect(WEEKS.map(nextWeek)).toEqual([2, 3, 4, 1]);
  });

  it("advances every Monday at 00:00 and never in between, for six weeks", () => {
    const changes = [START, ...missingMondays([START], MON + 41, EPOCH, allReady)];
    expect(changes.map((c) => c.week)).toEqual([1, 2, 3, 4, 1, 2]);
    expect(changes.every((c) => c.fromSec === 0 && isMonday(c.dayIndex, EPOCH))).toBe(true);
    // Sunday's last second is still Week 1; Monday's first second is Week 2.
    expect(weekAt(changes, MON + 6, DAY_SEC - 1)).toBe(1);
    expect(weekAt(changes, MON + 7, 0)).toBe(2);
    for (let d = 0; d < 42; d++) expect(weekAt(changes, MON + d, 43_200)).toBe((Math.floor(d / 7) % 4) + 1);
  });

  it("finds the next Monday from any day", () => {
    expect(nextMonday(MON, EPOCH)).toBe(MON + 7);
    expect(nextMonday(MON + 1, EPOCH)).toBe(MON + 7);
    expect(nextMonday(MON + 6, EPOCH)).toBe(MON + 7);
  });

  it("a stored decision is final: asking again adds nothing, whatever the readiness", () => {
    const changes = [START, ...missingMondays([START], MON + 7, EPOCH, allReady)];
    expect(missingMondays(changes, MON + 13, EPOCH, () => ({ ready: false, blockers: ["x"] }))).toEqual([]);
  });
});

describe("FOUR WEEKS: an incomplete next week never airs", () => {
  it("the current week repeats, with the reason, and the same next week is tried again the Monday after", () => {
    const changes = [START];
    changes.push(...missingMondays(changes, MON + 7, EPOCH, (w) => (w === 2 ? { ready: false, blockers: ["Thursday Intermediate: no lessons"] } : READY)));
    expect(changes[1]).toMatchObject({ dayIndex: MON + 7, week: 1, source: "held", reason: "Thursday Intermediate: no lessons" });
    changes.push(...missingMondays(changes, MON + 14, EPOCH, allReady));
    expect(changes[2]).toMatchObject({ dayIndex: MON + 14, week: 2, source: "auto" });
  });

  it("stays while Auto-program every day is off", () => {
    expect(decideMonday(3, READY, false)).toMatchObject({ week: 3, source: "held" });
  });
});

describe("FOUR WEEKS: manual override", () => {
  const manual: WeekChange = { dayIndex: MON + 1, fromSec: 15 * 3600, week: 3, source: "manual" };

  it("starts at its hour, and next Monday continues from it", () => {
    const changes = [START, manual];
    expect(weekAt(changes, MON + 1, 15 * 3600 - 1)).toBe(1);
    expect(weekAt(changes, MON + 1, 15 * 3600)).toBe(3);
    expect(changeAt(changes, MON + 5, 0)?.source).toBe("manual");
    expect(missingMondays(changes, MON + 7, EPOCH, allReady)).toMatchObject([{ dayIndex: MON + 7, week: 4 }]);
  });

  it("a week set by hand for Monday 00:00 is not replaced by the automatic advance", () => {
    const changes = [START, { ...manual, dayIndex: MON + 7, fromSec: 0 }];
    expect(missingMondays(changes, MON + 7, EPOCH, allReady)).toEqual([]);
    expect(weekAt(changes, MON + 7, 0)).toBe(3);
  });

  it("the day splits at the hour: each part airs only its own week, and what aired is kept", () => {
    const assets = [...fullWeek(1), ...fullWeek(3)];
    const weeks = weeksOfDay([START, manual], MON + 1);
    expect(weeks).toEqual([{ fromSec: 0, week: 1 }, { fromSec: 15 * 3600, week: 3 }]);
    const before = programDay({ ...byKind(assets), dayIndex: MON + 1 }, [{ fromSec: 0, week: 1 }]);
    const after = programDay({ ...byKind(assets), dayIndex: MON + 1, keep: before.slots, fromSec: 15 * 3600 }, weeks);
    const early = (s: { startSec: number }) => s.startSec < 15 * 3600;
    expect(after.slots.filter(early).map((s) => s.assetId)).toEqual(before.slots.filter(early).map((s) => s.assetId));
    const day = buildDay(after.slots, lookup(assets), bed, "tue", weeks);
    expect(validateDay(day, lookup(assets), "tue", weeks)).toEqual([]);
    for (const s of day) if (s.kind !== "bed") expect(s.assetId.startsWith(s.startSec < 15 * 3600 ? "w1-" : "w3-")).toBe(true);
    expect(day.some((s) => s.kind === "lesson" && s.startSec >= 15 * 3600)).toBe(true);
  });

  it("refuses a week with an empty day and level, and asks before starting one that is only incomplete", () => {
    const hole = fullWeek(2).filter((a) => !a.id.startsWith("w2-thu-intermediate"));
    const refused = manualSwitch(weekReadiness(2, hole, exactFor(hole)), true);
    expect(refused).toMatchObject({ ok: false, needsConfirm: false });
    expect(!refused.ok && refused.error).toContain("Thursday Intermediate");
    const few = fullWeek(2, 14);
    expect(manualSwitch(weekReadiness(2, few, exactFor(few)), false)).toMatchObject({ ok: false, needsConfirm: true });
    expect(manualSwitch(weekReadiness(2, few, exactFor(few)), true)).toEqual({ ok: true });
  });
});

describe("FOUR WEEKS: Ready / Not Ready (every day and level complete)", () => {
  const week2 = fullWeek(2);
  const cell = (assets: AssetInfo[], facts = exactFor(assets)) => {
    const r = weekReadiness(2, assets, facts);
    return { r, thu: r.cells.find((c) => c.weekday === "thu" && c.level === "intermediate")! };
  };
  const THU = "w2-thu-intermediate-";
  const setThu = (sec: number) => week2.map((a) => (a.id.startsWith(THU) ? { ...a, durationSec: sec } : a));

  it("a complete week is Ready in all 28 day and level cells", () => {
    const { r } = cell(week2);
    expect(r).toMatchObject({ ready: true, blockers: [], hasEmpty: false, lessons: 420 });
    expect(r.cells).toHaveLength(28);
    expect(r.cells.every((c) => c.ready && c.count === 15 && c.missingSec === 0)).toBe(true);
  });

  it("counts minutes from the lessons only, each once: exactly 180 is Ready, one second less is Not Ready", () => {
    const at180 = cell(setThu(720)); // 15 × 12 min
    expect(at180.thu).toMatchObject({ haveSec: 180 * 60, missingSec: 0, ready: true });
    const short = cell(setThu(720).map((a) => (a.id === `${THU}0` ? { ...a, durationSec: 719 } : a)));
    expect(short.thu).toMatchObject({ missingSec: 1, ready: false });
    expect(short.r.ready).toBe(false);
    expect(short.r.blockers).toEqual(["Thursday Intermediate: 1 min missing (179.9 of 180)"]);
    expect(cell(setThu(560)).r.blockers).toEqual(["Thursday Intermediate: 40 min missing (140 of 180)"]);
  });

  it("enough minutes with fewer than 15 lessons is Not Ready; lessons too long to air don't count", () => {
    const fourteen = cell(setThu(900).filter((a) => a.id !== `${THU}0`));
    expect(fourteen.r.blockers).toEqual(["Thursday Intermediate: 14 of 15 lessons"]);
    expect(cell(setThu(3600)).thu.count).toBe(0);
  });

  it("an empty cell is named, and another week's lessons never fill it", () => {
    expect(cell(week2.filter((a) => !a.id.startsWith(THU))).r).toMatchObject({ ready: false, hasEmpty: true, blockers: ["Thursday Intermediate: no lessons"] });
    const other = weekReadiness(4, week2, exactFor(week2));
    expect(other).toMatchObject({ ready: false, hasEmpty: true, lessons: 0 });
    expect(other.blockers).toContain("Monday Beginner: no lessons");
  });

  it("missing station IDs, phrases or music beds make every level of the day Not Ready", () => {
    for (const [kind, text] of [["station_id", "no station IDs"], ["phrase", "no Phrase of the Day"], ["music_bed", "no music beds"]] as const) {
      const { r, thu } = cell(week2.map((a) => (a.kind === kind ? { ...a, days: ALL_DAYS & ~dayBit("thu") } : a)));
      expect(r.blockers).toEqual([`Thursday: ${text}`]);
      expect(thu.missing).toEqual([text]);
      expect(r.cells.filter((c) => !c.ready).map((c) => c.weekday)).toEqual(["thu", "thu", "thu", "thu"]);
    }
  });

  it("every lesson needs a transcript, its Portuguese and proven sync", () => {
    const with1 = (f: TranscriptFacts | null) => {
      const facts = exactFor(week2);
      if (f) facts.set(`${THU}0`, f);
      else facts.delete(`${THU}0`);
      return cell(week2, facts).r;
    };
    expect(with1(null)).toMatchObject({ ready: false, blockers: ["Thursday Intermediate: 1 without a transcript"] });
    expect(with1({ portuguese: false, proven: true }).blockers).toEqual(["Thursday Intermediate: 1 without Portuguese"]);
    expect(with1({ portuguese: true, proven: false }).blockers).toEqual(["Thursday Intermediate: 1 with sync not proven"]);
  });

  it("Monday 00:00: too few minutes keeps the current week and says what is missing; once complete it starts by itself", () => {
    const readinessOf = (assets: AssetInfo[]) => (w: Week) => weekReadiness(w, assets, exactFor(assets));
    const held = missingMondays([START], MON + 7, EPOCH, readinessOf(setThu(560)));
    expect(held).toMatchObject([{ week: 1, source: "held", reason: "Thursday Intermediate: 40 min missing (140 of 180)" }]);
    expect(missingMondays([START], MON + 7, EPOCH, readinessOf(week2))).toMatchObject([{ week: 2, source: "auto", fromSec: 0 }]);
  });
});

describe("FOUR WEEKS: level and week honesty on air", () => {
  const assets = [...WEEKS.flatMap((w) => fullWeek(w, 15, 690)), make("Beginner-Old", "lesson", null, "beginner", ALL_DAYS, 700)];
  const map = lookup(assets);

  it("each hour plays only its level, day and week; each lesson exactly twice a day; all four weeks", () => {
    let rotation: RotationState = {};
    for (const week of WEEKS) {
      for (let d = 0; d < 7; d++) {
        const dayIndex = MON + (week - 1) * 7 + d;
        const weekday = weekdayOf(dayIndex, EPOCH);
        const weeks = [{ fromSec: 0, week }];
        const r = programDay({ ...byKind(assets), dayIndex, rotation }, weeks);
        rotation = r.rotation;
        const day = buildDay(r.slots, map, bed, weekday, weeks);
        expect(validateDay(day, map, weekday, weeks)).toEqual([]);
        expect(day.some((s) => s.healed === "week" || s.healed === "level" || s.healed === "day")).toBe(false);
        const plays = new Map<string, number>();
        for (const s of day) {
          if (s.kind !== "lesson") continue;
          expect(s.assetId.startsWith(`w${week}-${weekday}-${levelAt(s.startSec)}-`)).toBe(true);
          plays.set(s.assetId, (plays.get(s.assetId) ?? 0) + 1);
        }
        expect(plays.size).toBe(60);
        expect([...plays.values()].every((n) => n === 2)).toBe(true);
      }
    }
  });

  it("is the same for every listener, whatever order the Library comes in", () => {
    const weeks = [{ fromSec: 0, week: 2 as Week }];
    const a = programDay({ ...byKind(assets), dayIndex: MON + 7 }, weeks).slots.map((s) => s.assetId);
    const b = programDay({ ...byKind([...assets].reverse()), dayIndex: MON + 7 }, weeks).slots.map((s) => s.assetId);
    expect(b).toEqual(a);
  });

  it("a saved day holding another week's or no week's audio airs the bed instead", () => {
    const slot = (assetId: string, startSec: number) => ({ id: assetId, kind: "lesson" as const, assetId, startSec, durationSec: 700 });
    const weeks = [{ fromSec: 0, week: 1 as Week }];
    const day = buildDay([slot("w2-mon-beginner-0", 0), slot("Beginner-Old", 800), slot("w1-mon-beginner-0", 1600)], map, bed, "mon", weeks);
    expect(day.filter((s) => s.kind === "lesson").map((s) => s.assetId)).toEqual(["w1-mon-beginner-0"]);
    expect(day.filter((s) => s.healed === "week")).toHaveLength(2);
  });

  it("station IDs and phrases booked for some days air only on those days", () => {
    const own = [...fullWeek(2).filter((a) => a.kind === "lesson"), ...WEEKDAYS.flatMap((d) => [make(`id-${d}`, "station_id", 2, null, dayBit(d), 10), make(`ph-${d}`, "phrase", 2, null, dayBit(d), 30)])];
    let rotation: RotationState = {};
    for (let d = 7; d < 14; d++) {
      const r = programDay({ ...byKind(own), dayIndex: MON + d, rotation }, [{ fromSec: 0, week: 2 }]);
      rotation = r.rotation;
      const fillers = r.slots.filter((s) => s.kind === "station_id" || s.kind === "phrase");
      expect(fillers.length).toBeGreaterThan(24);
      for (const s of fillers) expect(s.assetId!.endsWith(weekdayOf(MON + d, EPOCH))).toBe(true);
    }
  });

  it("Week 1's fillers continue the rotation from before weeks existed", () => {
    const r = programDay({ ...byKind(assets), dayIndex: MON + 1, rotation: { station_id: { cycle: 5, played: ["w1-id0", "w1-id1", "w1-id2", "w1-id3"] } } }, [{ fromSec: 0, week: 1 }]);
    expect(r.slots.find((s) => s.kind === "station_id")?.assetId).toBe("w1-id4");
  });

  it("no week = never on air; the station bed fits any week", () => {
    expect(weekFits(make("x", "phrase", null, null, ALL_DAYS, 10), 1)).toBe(false);
    expect(weekFits(bed, 4)).toBe(true);
    expect(weekAtSec([{ fromSec: 0, week: 1 }, { fromSec: 3600, week: 2 }], 3600)).toBe(2);
  });
});

describe("FOUR WEEKS: uploads and the Library", () => {
  it("reads weeks from forms and from the address", () => {
    expect(["1", "4", "", "none", "5", "0"].map(parseWeek)).toEqual([1, 4, null, null, undefined, undefined]);
    expect(parseWeekFilter({ week: "3" })).toBe(3);
    expect(parseWeekFilter({ week: "none" })).toBe("none");
    expect(parseWeekFilter({ week: "9" })).toBeNull();
  });

  it("refuses a file whose name says another level or kind", () => {
    expect(nameMismatch("Advanced-Climate-Change.mp3", "lesson", "beginner")).toMatch(/Advanced/);
    expect(nameMismatch("Phrase-Break-a-Leg.mp3", "lesson", "beginner")).toMatch(/not uploaded/i);
    expect(nameMismatch("Station-ID-Bright.mp3", "phrase", null)).toMatch(/not uploaded/i);
    expect(nameMismatch("Music-Bed-Calm.mp3", "music_bed", null)).toBeNull();
    expect(nameMismatch("Beginner-Greetings.mp3", "lesson", "beginner")).toBeNull();
    expect(nameMismatch("My lesson.mp3", "lesson", "advanced")).toBeNull();
  });
});

describe("FOUR WEEKS: transcripts match per week, day and level", () => {
  const file = (week?: number): ImportFile => ({
    source: "x.pdf", level: "beginner", weekday: "mon", ...(week ? { week } : {}),
    lessons: [{ pdfTitle: "Greetings", audio: "Beginner-Greetings.mp3", lines: [{ speaker: "Denny", en: "Hello.", pt: "Olá.", pause: null }] }],
  });
  const lib = (id: string, week: number | null, level: Level = "beginner", day: Weekday = "mon"): LibraryLesson => ({ id, title: "Beginner-Greetings", kind: "lesson", level, days: dayBit(day), week, durationSec: 60 });
  const matched = (f: ImportFile, library: LibraryLesson[]) => matchLessons(f, library).map((r) => (r.status === "matched" ? r.asset.id : r.status));

  it("the same title in every week goes to its own week only", () => {
    const library = [lib("none", null), ...WEEKS.map((w) => lib(`w${w}`, w))];
    for (const w of WEEKS) expect(matched(file(w), library)).toEqual([`w${w}`]);
    expect(matched(file(), library)).toEqual(["w1"]); // the first files have no week: Week 1
  });

  it("never falls back to another week, level or day", () => {
    expect(matched(file(2), [lib("w1", 1), lib("none", null), lib("w2-adv", 2, "advanced"), lib("w2-tue", 2, "beginner", "tue")])).toEqual(["unmatched"]);
  });
});
