import { describe, expect, it } from "vitest";
import {
  assetFieldsFromProbe,
  blobPathnameFor,
  isAudioMimeType,
  isUploadKind,
  parseAssetPatch,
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
    expect(isUploadKind("music")).toBe(true);
    expect(isUploadKind("bed")).toBe(false);
    expect(isUploadKind(undefined)).toBe(false);
  });

  it("recognises audio mime types", () => {
    expect(isAudioMimeType("audio/mpeg")).toBe(true);
    expect(isAudioMimeType("Audio/WAV; codecs=1")).toBe(true);
    expect(isAudioMimeType("video/mp4")).toBe(false);
  });

  it("builds safe blob pathnames", () => {
    expect(blobPathnameFor("music", "Canção de Ninar (Live) 2024.MP3")).toBe("audio/music/cancao-de-ninar-live-2024.mp3");
    expect(blobPathnameFor("jingle", "***.wav")).toBe("audio/jingle/audio.wav");
    expect(blobPathnameFor("news", "no-extension")).toBe("audio/news/no-extension");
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

  it("validates asset edits", () => {
    expect(parseAssetPatch(form({ title: " A ", artist: "", kind: "ad", weight: "1.26" }))).toEqual({
      ok: true,
      value: { title: "A", artist: null, kind: "ad", weight: 1.3 },
    });
    expect(parseAssetPatch(form({ title: "", kind: "music", weight: "1" })).ok).toBe(false);
    expect(parseAssetPatch(form({ title: "A", kind: "bed", weight: "1" })).ok).toBe(false);
    expect(parseAssetPatch(form({ title: "A", kind: "music", weight: "3" })).ok).toBe(false);
    expect(parseAssetPatch(form({ title: "A", kind: "music", weight: "abc" })).ok).toBe(false);
  });

  it("parses library search params", () => {
    expect(parseLibraryQuery({ q: "  night ", kind: "jingle" })).toEqual({ q: "night", kind: "jingle" });
    expect(parseLibraryQuery({ kind: ["bed", "music"] })).toEqual({ q: "", kind: "bed" });
    expect(parseLibraryQuery({ kind: "nope" })).toEqual({ q: "", kind: null });
  });
});
