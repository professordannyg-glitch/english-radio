import { describe, expect, it } from "vitest";
import {
  assetFieldsFromProbe,
  blobPathnameFor,
  isAudioMimeType,
  isUploadKind,
  audioSizeWarning,
  parseAssetPatch,
  itemsForDay,
  parseDayFilter,
  parseDays,
  parseLibraryQuery,
  titleFromFileName,
} from "@/lib/library";

const form = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
};

describe("library helpers", () => {
  it("accepts only upload kinds (the station bed is seeded, not uploaded)", () => {
    expect(isUploadKind("lesson")).toBe(true);
    expect(isUploadKind("bed")).toBe(false);
    expect(isUploadKind(undefined)).toBe(false);
  });

  it("recognises audio mime types", () => {
    expect(isAudioMimeType("audio/mpeg")).toBe(true);
    expect(isAudioMimeType("Audio/WAV; codecs=1")).toBe(true);
    expect(isAudioMimeType("video/mp4")).toBe(false);
  });

  it("builds safe blob pathnames", () => {
    expect(blobPathnameFor("lesson", "Canção de Ninar (Live) 2024.MP3")).toBe("audio/lesson/cancao-de-ninar-live-2024.mp3");
    expect(blobPathnameFor("station_id", "***.wav")).toBe("audio/station_id/audio.wav");
    expect(blobPathnameFor("phrase", "no-extension")).toBe("audio/phrase/no-extension");
  });

  it("derives a title from the file name", () => {
    expect(titleFromFileName("01_Night_Drive.mp3")).toBe("01 Night Drive");
    expect(titleFromFileName(".mp3")).toBe(".mp3");
  });

  it("maps probe results and rejects files without a duration", () => {
    expect(assetFieldsFromProbe({ durationSec: 201.23456, title: " Song ", artist: " Band " }, "x.mp3")).toEqual({
      title: "Song",
      artist: "Band",
      durationSec: 201.235,
    });
    expect(assetFieldsFromProbe({ durationSec: 30 }, "Station_ID.wav")).toEqual({
      title: "Station ID",
      artist: null,
      durationSec: 30,
    });
    expect(assetFieldsFromProbe({}, "broken.mp3")).toHaveProperty("error");
    expect(assetFieldsFromProbe({ durationSec: Number.NaN }, "broken.mp3")).toHaveProperty("error");
  });

  it("reads lesson weekdays (§16): a mask 1–127, and a lesson must pick at least one day", () => {
    for (const missing of [undefined, null, ""]) expect(parseDays(missing)).toBeUndefined();
    expect(parseDays("1")).toBe(1); // Monday only
    expect(parseDays(65)).toBe(65); // Monday + Sunday
    expect(parseDays("127")).toBe(127); // all seven ticked
    for (const bad of ["0", "128", "-1", "1.5", "mon"]) expect(parseDays(bad)).toBeUndefined();
    expect(parseAssetPatch(form({ title: "A", kind: "lesson", level: "beginner", days: "1", weight: "1" }))).toMatchObject({ ok: true, value: { days: 1 } });
    expect(parseAssetPatch(form({ title: "A", kind: "lesson", level: "beginner", days: "0", weight: "1" })).ok).toBe(false);
    // No "Every day" default any more: a lesson with no day picked is refused.
    expect(parseAssetPatch(form({ title: "A", kind: "lesson", level: "beginner", weight: "1" })).ok).toBe(false);
    // Since the 4-week system (§19) station IDs, phrases and beds have days too; without the field they play every day.
    expect(parseAssetPatch(form({ title: "A", kind: "phrase", days: "1", weight: "1" }))).toMatchObject({ ok: true, value: { days: 1 } });
    expect(parseAssetPatch(form({ title: "A", kind: "station_id", weight: "1" }))).toMatchObject({ ok: true, value: { days: 127 } });
  });

  it("validates asset edits", () => {
    expect(parseAssetPatch(form({ title: " A ", artist: "", kind: "station_id", level: "advanced", weight: "1.26" }))).toEqual({
      ok: true,
      value: { title: "A", artist: null, kind: "station_id", level: null, days: 127, week: null, weight: 1.3 },
    });
    expect(parseAssetPatch(form({ title: "A", kind: "lesson", level: "elementary", days: "127", weight: "1" }))).toMatchObject({ ok: true, value: { level: "elementary" } });
    expect(parseAssetPatch(form({ title: "A", kind: "lesson", level: "expert", weight: "1" })).ok).toBe(false);
    // Strict level matching: a lesson without a level would never air, so it is refused.
    expect(parseAssetPatch(form({ title: "A", kind: "lesson", level: "", weight: "1" })).ok).toBe(false);
    // Phrases of the Hour have no level (they play in every hour): any level sent is dropped.
    expect(parseAssetPatch(form({ title: "A", kind: "phrase", level: "beginner", weight: "1" }))).toMatchObject({ ok: true, value: { level: null } });
    expect(parseAssetPatch(form({ title: "", kind: "lesson", weight: "1" })).ok).toBe(false);
    expect(parseAssetPatch(form({ title: "A", kind: "bed", weight: "1" })).ok).toBe(false);
    expect(parseAssetPatch(form({ title: "A", kind: "lesson", weight: "3" })).ok).toBe(false);
    expect(parseAssetPatch(form({ title: "A", kind: "lesson", weight: "abc" })).ok).toBe(false);
  });

  it("parses library search params", () => {
    expect(parseLibraryQuery({ q: "  night ", kind: "station_id" })).toEqual({ q: "night", kind: "station_id" });
    expect(parseLibraryQuery({ kind: ["bed", "lesson"] })).toEqual({ q: "", kind: "bed" });
    expect(parseLibraryQuery({ kind: "nope" })).toEqual({ q: "", kind: null });
  });
});

describe("Library day view (§16)", () => {
  const item = (title: string, kind: "lesson" | "station_id" | "phrase", level: "beginner" | "advanced" | null, days: number) => ({ title, kind, level, days });
  const items = [
    item("Adv-Mon", "lesson", "advanced", 1),
    item("ID-1", "station_id", null, 127),
    item("Beg-Every", "lesson", "beginner", 127),
    item("Beg-Tue", "lesson", "beginner", 2),
    item("Beg-Mon", "lesson", "beginner", 1),
    item("Phrase-1", "phrase", null, 127),
  ];
  it("shows only what airs that day: its lessons by level, then level-free items", () => {
    expect(itemsForDay(items, "mon").map((a) => a.title)).toEqual(["Beg-Every", "Beg-Mon", "Adv-Mon", "ID-1", "Phrase-1"]);
    expect(itemsForDay(items, "tue").map((a) => a.title)).toEqual(["Beg-Every", "Beg-Tue", "ID-1", "Phrase-1"]);
    expect(itemsForDay(items, "sun").map((a) => a.title)).toEqual(["Beg-Every", "ID-1", "Phrase-1"]);
    expect(itemsForDay(items, "all")).toHaveLength(items.length);
  });
  it("reads the day from the address", () => {
    expect(parseDayFilter({ day: "wed" })).toBe("wed");
    expect(parseDayFilter({ day: "all" })).toBe("all");
    expect(parseDayFilter({ day: "funday" })).toBeNull();
    expect(parseDayFilter({})).toBeNull();
  });
});

describe("audioSizeWarning", () => {
  it("warns about stereo or heavy files and stays quiet for small mono speech", () => {
    expect(audioSizeWarning({ channels: 1, bitrate: 48_000 })).toBeNull();
    expect(audioSizeWarning({})).toBeNull();
    expect(audioSizeWarning({ channels: 2, bitrate: 48_000 })).toMatch(/stereo/);
    expect(audioSizeWarning({ channels: 1, bitrate: 128_000 })).toMatch(/128 kbps/);
  });
});
