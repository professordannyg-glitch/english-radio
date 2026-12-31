import { describe, expect, it } from "vitest";
import type { ImportFile } from "@/lib/transcript-import";
import {
  auditRepeats, DAY_SEC, HALF_HOUR_SEC, LEVELS, TIME_CHECK_ID, TIME_CHECK_SEC, WEEKDAYS,
  autoProgramDay, autoProgramDayWithState, buildDay, clockTime12, dayStartUTCms, levelAt, lessonCapacitySec, timeCheckAt, timeCheckOf, validateDay, weekdayOf,
  type AssetInfo, type Level, type RotationState,
} from "@/lib/scheduler";
import { FRAME_BYTES, FRAME_SEC, timeCheckMp3 } from "@/lib/audio/time-check-mp3";
import { TIME_VOICE_AT_SEC, parseTimeVoice, timeVoiceOf, timeVoiceUrl } from "@/lib/time-voice";
import { readFileSync, readdirSync } from "node:fs";

const EPOCH = Date.UTC(2026, 0, 1, 3); // Thursday 1 Jan 2026, midnight in Brazil
const MON = 4;
const asset = (id: string, kind: AssetInfo["kind"], durationSec: number, extra: Partial<AssetInfo> = {}): AssetInfo => ({ id, kind, title: id, artist: null, durationSec, weight: 1, level: null, week: 1, ...extra });

/** The real Week 1: every lesson's true length, on its own day and level. */
const LESSONS: AssetInfo[] = readdirSync("data/transcripts")
  .filter((f) => f.endsWith(".json") && !/^(week|christmas|new-years)-/.test(f))
  .sort()
  .flatMap((f) => {
    const file = JSON.parse(readFileSync(`data/transcripts/${f}`, "utf8")) as ImportFile;
    return file.lessons.map((l, i) => asset(`${f}-${i}`, "lesson", l.audioDurationSec!, { level: file.level, days: 1 << WEEKDAYS.indexOf(file.weekday) }));
  });
const library = (lessons: AssetInfo[], music = true) => ({
  epochUTCms: EPOCH,
  week: 1 as const,
  timeCheck: true,
  lessons,
  stationIds: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => asset(`id${i}`, "station_id", 8 + i)),
  phrases: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => asset(`ph${i}`, "phrase", 20 + i)),
  musicBeds: music ? [0, 1, 2].map((i) => asset(`mb${i}`, "music_bed", 180)) : [],
  bed: asset("bed", "bed", 60),
});
type Lib = ReturnType<typeof library>;
const assetMap = (lib: Lib) => new Map([...lib.lessons, ...lib.stationIds, ...lib.phrases, ...lib.musicBeds, lib.bed].map((a) => [a.id, a]));
const airedDay = (lib: Lib, dayIndex: number, rotation?: RotationState) =>
  buildDay(autoProgramDay({ ...lib, dayIndex, rotation }), assetMap(lib), lib.bed, weekdayOf(dayIndex, EPOCH), [{ fromSec: 0, week: 1 }]);

describe("LIVE TIME ANNOUNCEMENT (permanent invariant, CLAUDE.md §20)", () => {
  const lib = library(LESSONS);
  const week = [0, 1, 2, 3, 4, 5, 6].map((d) => airedDay(lib, MON + d));

  it("airs exactly at every :00 and :30, 48 times a day, all week with the real lesson lengths", () => {
    expect(LESSONS).toHaveLength(431);
    for (const day of week) {
      const checks = day.filter((s) => s.kind === "time");
      expect(checks.map((s) => s.startSec)).toEqual(Array.from({ length: 48 }, (_, i) => i * HALF_HOUR_SEC));
      expect(checks.every((s) => s.durationSec === TIME_CHECK_SEC && s.assetId === TIME_CHECK_ID && s.healed === null)).toBe(true);
    }
  });

  it("never interrupts a lesson: every lesson airs whole and none crosses :00 or :30", () => {
    const length = new Map(LESSONS.map((l) => [l.id, l.durationSec]));
    for (const day of week) {
      for (const s of day.filter((x) => x.kind === "lesson")) {
        expect(s.durationSec).toBeCloseTo(length.get(s.assetId)!, 2);
        expect(Math.floor(s.startSec / HALF_HOUR_SEC)).toBe(Math.floor((s.endSec - 0.001) / HALF_HOUR_SEC));
      }
    }
  });

  it("keeps the older rules: level, day, week, no gaps, no early repeats, only short pauses", () => {
    week.forEach((day, d) => {
      expect(validateDay(day, assetMap(lib), weekdayOf(MON + d, EPOCH), [{ fromSec: 0, week: 1 }])).toEqual([]);
      for (const s of day) if (s.kind === "bed") expect(s.durationSec).toBeLessThan(120); // one filler at a time leaves pauses (§28)
      for (const level of LEVELS) {
        const aired = day.filter((s) => s.kind === "lesson" && levelAt(s.startSec) === level).map((s) => s.assetId);
        expect(new Set(aired.slice(0, 15)).size).toBe(15); // all 15 before any repeat
      }
    });
  });

  it("uses the time well: about four lessons an hour, like the day without announcements", () => {
    for (const [d, day] of week.entries()) {
      const plain = buildDay(autoProgramDay({ ...lib, timeCheck: false, dayIndex: MON + d }), assetMap(lib), lib.bed);
      const lessonSec = (x: typeof day) => x.filter((s) => s.kind === "lesson").reduce((n, s) => n + s.durationSec, 0);
      expect(lessonSec(day)).toBeGreaterThan(0.85 * lessonSec(plain));
    }
  });

  it("is the same day for every listener, whatever the library order", () => {
    const reversed = { ...lib, lessons: [...lib.lessons].reverse(), stationIds: [...lib.stationIds].reverse(), phrases: [...lib.phrases].reverse() };
    expect(autoProgramDay({ ...reversed, dayIndex: MON })).toEqual(autoProgramDay({ ...lib, dayIndex: MON }));
  });

  it("15 shorter lessons (Week 2 lengths): all air before any repeats, all day long", () => {
    const short = LESSONS.filter((l) => l.id !== "friday-intermediate.json-15").map((l, i) => ({ ...l, durationSec: 380 + ((i * 37) % 150) })); // the made-up lengths go by position: a lesson added later must not move them
    const day = airedDay(library(short), MON);
    for (const r of auditRepeats(day)) {
      expect(r.early).toBe(0);
      expect(r.lessons).toBeGreaterThanOrEqual(15);
    }
  });

  it("every pool as it really is (15 to 17 lessons), with short lessons: none airs again before all have aired as often", () => {
    for (let shift = 0; shift < 12; shift++) {
      const short = LESSONS.map((l, i) => ({ ...l, durationSec: 380 + (((i + shift) * 37) % 150) }));
      const day = airedDay(library(short), MON);
      for (const level of LEVELS) {
        const plays = new Map(short.filter((l) => l.level === level && l.days === 1).map((l) => [l.id, 0]));
        for (const s of day.filter((x) => x.kind === "lesson" && levelAt(x.startSec) === level)) {
          expect(plays.get(s.assetId), `${level} ${s.assetId} shift ${shift}`).toBe(Math.min(...plays.values()));
          plays.set(s.assetId, plays.get(s.assetId)! + 1);
        }
      }
    }
  }, 60_000);

  it("a lesson too long for half an hour is never cut: the :30 announcement waits for its end and says that time", () => {
    const long = LEVELS.map((level: Level) => asset(`long-${level}`, "lesson", 2400, { level }));
    const l = library(long);
    expect(2400).toBeLessThan(lessonCapacitySec(l.stationIds, l.phrases, true));
    const day = airedDay(l, MON);
    const lesson = day.find((s) => s.kind === "lesson")!;
    const after = day[day.indexOf(lesson) + 1]!;
    expect(lesson.durationSec).toBe(2400);
    expect(after.kind).toBe("time");
    expect(after.startSec).toBe(lesson.endSec);
    expect(timeCheckOf(after, MON, EPOCH).brasilia).toBe(clockTime12(dayStartUTCms(MON, EPOCH) + after.startSec * 1000, "America/Sao_Paulo"));
    expect(validateDay(day, assetMap(l))).toEqual([]);
  });

  it("still airs in an hour with no lessons, and without music beds", () => {
    const day = airedDay(library([], false), MON);
    expect(day.filter((s) => s.kind === "time")).toHaveLength(48);
    expect(day.at(-1)!.endSec).toBe(DAY_SEC);
  });

  it("re-planning from the next hour keeps what aired, even a day programmed before this rule", () => {
    const before = autoProgramDayWithState({ ...lib, timeCheck: false, dayIndex: MON });
    const from = 15 * 3600;
    const after = autoProgramDay({ ...lib, dayIndex: MON, keep: before.slots, fromSec: from });
    expect(after.filter((s) => s.startSec < from)).toEqual(before.slots.filter((s) => s.startSec < from));
    expect(after.filter((s) => s.kind === "time").map((s) => s.startSec)).toEqual(Array.from({ length: 18 }, (_, i) => from + i * HALF_HOUR_SEC));
  });
});

describe("time announcement: both time zones", () => {
  it("says the exact sentence", () => {
    expect(timeCheckAt(Date.UTC(2026, 11, 23, 1, 30)).sentence).toBe(
      "Coming to you live from Brazil, it is 10:30 PM Brasília Time, or 8:30 PM Eastern for our listeners in the States.",
    );
  });
  it("follows US daylight saving: two hours apart in winter, one in summer", () => {
    expect(timeCheckAt(Date.UTC(2026, 0, 15, 15))).toMatchObject({ brasilia: "12:00 PM", eastern: "10:00 AM" });
    expect(timeCheckAt(Date.UTC(2026, 6, 15, 15))).toMatchObject({ brasilia: "12:00 PM", eastern: "11:00 AM" });
  });
  it("is right at the change itself (8 March and 1 November 2026, 2 AM Eastern)", () => {
    expect(timeCheckAt(Date.UTC(2026, 2, 8, 6, 30))).toMatchObject({ brasilia: "3:30 AM", eastern: "1:30 AM" });
    expect(timeCheckAt(Date.UTC(2026, 2, 8, 7, 0))).toMatchObject({ brasilia: "4:00 AM", eastern: "3:00 AM" });
    expect(timeCheckAt(Date.UTC(2026, 10, 1, 5, 30))).toMatchObject({ brasilia: "2:30 AM", eastern: "1:30 AM" });
    expect(timeCheckAt(Date.UTC(2026, 10, 1, 6, 30))).toMatchObject({ brasilia: "3:30 AM", eastern: "1:30 AM" });
  });
  it("handles midnight in Brazil (the day before in the States)", () => {
    expect(timeCheckOf({ startSec: 0 }, MON, EPOCH)).toMatchObject({ brasilia: "12:00 AM", eastern: "10:00 PM" });
  });
  it("uses plain spaces, so the server and every browser render the same text", () => {
    expect(clockTime12(EPOCH, "America/Sao_Paulo")).toBe("12:00 AM");
  });
});

describe("time announcement: voice", () => {
  const name = (utcMs: number) => timeVoiceUrl(utcMs).split("/").pop()!;
  it("asks for the audio of exactly the times in its sentence, all year, both US clock changes included", () => {
    const say = (t: string) => `${Number(t.slice(0, 2)) % 12 || 12}:${t.slice(2)} ${Number(t.slice(0, 2)) < 12 ? "AM" : "PM"}`;
    for (let i = 0; i < 365 * 24; i += 5) {
      const at = EPOCH + i * 3_600_000 + (i % 60) * 60_000;
      const times = parseTimeVoice(name(at));
      const { brasilia, eastern } = timeCheckAt(at);
      expect(times && { brasilia: say(times.brasilia), eastern: say(times.eastern) }).toEqual({ brasilia, eastern });
    }
  });
  it("refuses times that can't be on air together", () => {
    expect(parseTimeVoice("v1-1630-1430")).toEqual({ brasilia: "1630", eastern: "1430" });
    for (const bad of ["v1-1630-1431", "v1-1630-1630", "v1-1630-1330", "v1-2460-2260", "v0-1630-1430", "../../etc"]) expect(parseTimeVoice(bad), bad).toBeNull();
  });
  it("alternates the female and the male voice, day after day, never the same one twice running", () => {
    const lib = library(LESSONS);
    let last = "";
    for (let d = 0; d < 7; d++) {
      for (const s of airedDay(lib, MON + d).filter((x) => x.kind === "time")) {
        const voice = timeVoiceOf(Math.floor(s.startSec / 60) % 60);
        expect(voice, `day ${d}, ${s.startSec}`).not.toBe(last);
        last = voice;
      }
    }
  });
  it("has the whole announcement for every hour and half hour, summer and winter, exactly as long as its segment", () => {
    for (const day of [Date.UTC(2026, 0, 15, 3), Date.UTC(2026, 6, 15, 3)]) {
      for (let i = 0; i < 48; i++) {
        const mp3 = timeCheckMp3(name(day + i * 1_800_000));
        expect(mp3, `half hour ${i}`).not.toBeNull();
        expect((mp3!.length / FRAME_BYTES) * FRAME_SEC).toBeCloseTo(TIME_CHECK_SEC, 6);
        for (let k = 0; k < mp3!.length; k += FRAME_BYTES) expect(mp3![k]! === 0xff && mp3![k + 1] === mp3![1] && mp3![k + 2] === mp3![2]).toBe(true);
        expect(mp3!.subarray(-FRAME_BYTES)).toEqual(mp3!.subarray(-2 * FRAME_BYTES, -FRAME_BYTES)); // it ends in silence, before the next item
      }
    }
    expect(Math.round(TIME_VOICE_AT_SEC / FRAME_SEC) * FRAME_SEC).toBeCloseTo(TIME_VOICE_AT_SEC, 6);
  });
  it("never says another time when a clip is missing", () => expect(timeCheckMp3("v1-1610-1410")).toBeNull());
});
