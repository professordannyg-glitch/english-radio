// Titles listeners see (CLAUDE.md §23): display only.
import { SPECIAL_SONGS } from "@/lib/specials";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { displayTitle } from "@/lib/display-title";
import { shareText } from "@/lib/share";
import { specialOfTitle } from "@/lib/specials";
import type { ImportFile } from "@/lib/transcript-import";

const LESSONS = readdirSync("data/transcripts").flatMap((f) =>
  (JSON.parse(readFileSync(`data/transcripts/${f}`, "utf8")) as ImportFile).lessons.map((l) => (l.audio ?? l.pdfTitle).replace(/\.mp3$/, "")),
);

describe("DISPLAY TITLES", () => {
  it.each([
    // Christmas
    ["Christmas-ChristmasEve-Beginner-Texas-Away-in-a-Manger", "Christmas Eve — Beginner — Texas — Away in a Manger"],
    ["Christmas-ChristmasEve-Advanced-WashingtonDC-Mary-Did-You-Know", "Christmas Eve — Advanced — Washington DC — Mary Did You Know"],
    ["Christmas-ChristmasEve-Elementary-California-I-Heard-the-Bells-on-Christmas-Day", "Christmas Eve — Elementary — California — I Heard the Bells on Christmas Day"],
    ["Christmas-ChristmasDay-Intermediate-NewYorkCity-God-Rest-Ye-Merry-Gentlemen", "Christmas Day — Intermediate — New York City — God Rest Ye Merry Gentlemen"],
    // Weeks 1–4 and top-ups: filing words (week, top-up and the weekday next to them) are left out
    ["Beginner-Viral-The-Mango-Stand-on-Calle-Ocho", "Beginner — Viral — The Mango Stand on Calle Ocho"],
    ["Intermediate-Viral-Friday-TopUp-The-Foghorn-Keeper-Who-Built-a-Night-School", "Intermediate — Viral — The Foghorn Keeper Who Built a Night School"],
    ["Elementary-Viral-Week2-TopUp-Wednesday-A-Violin-Lesson-Above-the-Bodega", "Elementary — Viral — A Violin Lesson Above the Bodega"],
    ["Elementary-Tuesday-Viral-The-Library-Card", "Elementary — Viral — The Library Card"],
    ["Beginner-Music-And-Movies-At-Home-On-Saturday-Night", "Beginner — Music and Movies at Home on Saturday Night"],
    ["Beginner-Monday-Morning", "Beginner — Monday Morning"],
    ["Beginner-Viral-Tuesday-Flowers-at-the-Corner-Bodega", "Beginner — Viral — Tuesday Flowers at the Corner Bodega"],
    ["Beginner-At-School", "Beginner — At School"],
    ["Work Life Balance", "Work Life Balance"],
    // Station IDs, phrases, music beds
    ["Station-ID-Christmas-ChristmasEve-03", "Station ID — Christmas Eve"],
    ["Station-ID-R8-08-Wherever-You-Are", "Station ID — Wherever You Are"],
    ["Station-ID-Friday-Viral-08-KeepGoing", "Station ID — Keep Going"],
    ["Station-ID-R5-05-FalaEmCena", "Station ID — Fala em Cena"],
    ["Phrase-Christmas-ChristmasEve-07-Joy-to-the-world", "Phrase of the Day — Christmas Eve — Joy to the World"],
    ["Phrase-Sunday-08-TX-All-Hat-And-No-Cattle-Advanced", "Phrase of the Day — Texas — All Hat and No Cattle"],
    ["Phrase-R8-05-NYC-Take-The-A-Train-Elementary", "Phrase of the Day — New York City — Take the A Train"],
    ["Phrase-Week2-Thursday-Topup-Viral-02-DC-Across-the-River", "Phrase of the Day — Washington DC — Across the River"],
    ["Music-Bed-Christmas-ChristmasEve-Christmas-Warm-Home", "Christmas Eve — Christmas Warm Home"],
    ["Music-Bed-Week2-TopUp-Wednesday-Viral-Wednesday-Fresh-Start", "Wednesday Fresh Start"],
    ["Music-Bed-Sunday-Breeze", "Sunday Breeze"],
    // Future uploads, however they are written
    ["christmas-christmaseve-beginner-texas-away-in-a-manger.mp3", "Christmas Eve — Beginner — Texas — Away in a Manger"],
    ["Advanced_The_IELTS_Exam_Of_The_Year", "Advanced — The IELTS Exam of the Year"],
    ["BEGINNER-VIRAL-THE-RED-KITE", "Beginner — Viral — The Red Kite"],
    ["Intermediate-Viral-Week4-Monday-TopUp-What-We-Hope-For", "Intermediate — Viral — What We Hope For"],
    ["Beginner", "Beginner"],
    ["", ""],
  ])("%s → %s", (file, shown) => expect(displayTitle(file)).toBe(shown));

  it("cleans every lesson that has a script: no dashes inside words, nothing lost but filing words, and stable", () => {
    expect(LESSONS.length).toBeGreaterThan(1000);
    const letters = (s: string) => s.toLowerCase().replace(/week\d|topup|(?:mon|tues|wednes|thurs|fri|satur|sun)day|[^a-z0-9]/g, "");
    for (const t of LESSONS) {
      const shown = displayTitle(t);
      expect(shown, t).not.toMatch(/[-_]| {2}|^ | $/);
      expect(shown, t).toMatch(/^[A-Z0-9]/);
      for (const part of shown.split(" — ")) expect(part, t).toMatch(/^[A-Z0-9]/);
      expect(displayTitle(shown), t).toBe(shown);
      expect(letters(shown), t).toBe(letters(t.replace(/^Christmas-(?=Christmas)/, "").replace(/^New ?Year[- ]DEC ?31/i, "New Years Eve").replace(/^New ?Year[- ]JAN ?1(?!\d)/i, "New Years Day")));
    }
  });

  it("is only for reading: the stored title still decides what is a special, and sharing uses the clean one", () => {
    const file = "Christmas-ChristmasEve-Beginner-Texas-Away-in-a-Manger";
    displayTitle(file);
    expect(specialOfTitle(file)?.id).toBe("christmas-eve");
    expect(shareText({ lessonTitle: displayTitle(file), level: "beginner" })).toContain('"Christmas Eve — Beginner — Texas — Away in a Manger"');
    // Nothing that matches, stores, times or schedules may use it.
    for (const f of readdirSync("lib").filter((n) => n.endsWith(".ts") && !n.startsWith("display-title"))) {
      expect(readFileSync(`lib/${f}`, "utf8"), f).not.toContain("display-title");
    }
  });

  it("the player shows titles in full: they wrap and are never cut", () => {
    const player = readFileSync("components/player/station-player.tsx", "utf8");
    expect(player).not.toMatch(/truncate|line-clamp|text-ellipsis/);
    expect(player.match(/break-words[^>]*>\{titleOf\(/g)).toHaveLength(3);
  });
});

describe("Christmas songs (CLAUDE.md §22)", () => {
  it("Now Playing shows the owner's exact title for all 16 songs, never the words Music Bed", () => {
    expect(displayTitle("God Rest Ye Merry Gentlemen (Joy) Professor Denny English Radio Choir")).toBe("God Rest Ye Merry Gentlemen (Joy) Professor Denny English Radio Choir");
    const songs = Object.values(SPECIAL_SONGS).flat();
    expect(songs).toHaveLength(16);
    for (const song of songs) {
      const clean = `${song} Professor Denny English Radio Choir`;
      for (const stored of [clean, `${clean}.mp3`, `Music-Bed-${clean.replace(/[ ()]+/g, "-")}`, `Music-Bed-Christmas-ChristmasEve-${clean}`]) expect(displayTitle(stored), stored).toBe(clean);
    }
  });
});

describe("NEW YEAR titles (CLAUDE.md §27)", () => {
  it("shows clean titles for every New Year file", () => {
    expect(displayTitle("NewYear DEC31 Elementary Texas Colt s Ranch New Year")).toBe("New Year's Eve — Elementary — Texas — Colt's Ranch New Year");
    expect(displayTitle("Station-ID-NewYear-NewYearsDay-01")).toBe("Station ID — New Year's Day");
    const files = Object.keys(JSON.parse(readFileSync("lib/fixtures/new-year-lengths.json", "utf8")) as Record<string, number>);
    for (const f of files.filter((n) => !n.startsWith("Quote"))) for (const stored of [f, f.replace(/\.mp3$/, "").replace(/-/g, " ")]) {
      const shown = displayTitle(stored);
      expect(displayTitle(shown)).toBe(shown);
      expect(shown).not.toMatch(/[-_]|DEC31|JAN1|NewYear/);
    }
  });
});
