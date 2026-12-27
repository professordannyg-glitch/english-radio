import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { filedByName, mp3sInZip, zipPlace } from "@/lib/week-zip";

/** A small zip built here: [path, content, packed?]. */
function zipOf(files: readonly [string, string, boolean][]): Blob {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [path, text, packed] of files) {
    const name = Buffer.from(path);
    const raw = Buffer.from(text);
    const data = packed ? deflateRawSync(raw) : raw;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(packed ? 8 : 0, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(at, 42);
    parts.push(local, name, data);
    list.push(entry, name);
    at += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return new Blob([new Uint8Array(Buffer.concat([...parts, directory, end]))]);
}

describe("A WEEK'S ZIP FILES (§24.11)", () => {
  it("reads the week and the day from the zip's name, and nothing it doesn't say", () => {
    expect(zipPlace("radio-week4-sunday-viral-sfx-advanced.zip")).toEqual({ week: 4, day: "sun" });
    expect(zipPlace("Week 2 Monday.zip")).toEqual({ week: 2, day: "mon" });
    expect(zipPlace("lessons.zip")).toEqual({ week: null, day: null });
    expect(zipPlace("week40-monday-tuesday.zip")).toEqual({ week: null, day: null });
  });

  it("files each audio by its own name; music beds are left out", () => {
    expect(filedByName("Advanced-Viral-The-Cartographer.mp3")).toEqual({ kind: "lesson", level: "advanced" });
    expect(filedByName("Station-ID-Week4-Sunday-Viral-02-Levels.mp3")).toEqual({ kind: "station_id", level: null });
    expect(filedByName("Phrase-Week4-Sunday-Viral-03-FL-The-Everglades.mp3")).toEqual({ kind: "phrase", level: null });
    expect(filedByName("Quote-Elementary-One-Moment-The-Buddha.mp3")).toEqual({ kind: "quote", level: "elementary" });
    // New Year (§27): the special stands in front of the level.
    expect(filedByName("NewYear-DEC31-Beginner-Texas-Leo-Counts-the-Last-Ten-Seconds-in-Austin.mp3")).toEqual({ kind: "lesson", level: "beginner" });
    expect(filedByName("Quote-NewYear-NewYearsEve-Advanced-Begin-Anywhere-John-Cage.mp3")).toEqual({ kind: "quote", level: "advanced" });
    expect(filedByName("Music-Bed-Week4-Sunday-Viral-Sunday-River-Walk.mp3")).toBe("skip");
    expect(filedByName("recording-7.mp3")).toBeNull();
  });

  it("gives back every MP3 unchanged, packed or not, and ignores other files", async () => {
    const long = "sound ".repeat(5000);
    const found = await mp3sInZip(zipOf([["LEIA-ME.txt", "x", false], ["a/Beginner-One.mp3", long, true], ["Beginner-Two.mp3", "two", false], ["__MACOSX/._Beginner-One.mp3", "junk", false]]));
    expect(found.map((f) => f.name)).toEqual(["Beginner-One.mp3", "Beginner-Two.mp3"]);
    expect(await (await found[0]!.open()).text()).toBe(long);
    expect(await (await found[1]!.open()).text()).toBe("two");
  });

  it("says so when the file is not a zip", async () => {
    await expect(mp3sInZip(new Blob(["not a zip"]))).rejects.toThrow("can't be read");
  });
});
