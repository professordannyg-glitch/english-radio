// Special days (CLAUDE.md §22): on a few dates the station plays only that day's own audio, whatever week is active.
// Pure: no DB, no Date.now(). Nothing is stored and nothing is deleted: the date alone turns a special on at 00:00
// station time and off again at the next 00:00, and the weeks (§19) never notice.
// Also loaded by plain Node (deploy import): no imports with runtime code from here.

export interface Special {
  id: "christmas-eve" | "christmas-day" | "new-years-eve" | "new-years-day";
  /** Station date (America/Sao_Paulo). */
  date: string;
  label: string;
  greeting: string;
  /** Shown in the Studio next to the label. */
  emoji: string;
  wish: string;
  /** Lessons of 13 to 17 minutes: planned by the full hour, so one may run past :30 (§22). */
  byHour?: true;
}

export const SPECIALS: readonly Special[] = [
  {
    id: "christmas-eve",
    date: "2026-12-24",
    label: "Christmas Eve Special",
    greeting: "Merry Christmas! Today every hour brings you Christmas lessons from Professor Denny and Teacher Anna.",
    emoji: "🎄",
    wish: "Merry Christmas!",
  },
  {
    id: "christmas-day",
    date: "2026-12-25",
    label: "Christmas Day Special",
    greeting: "Merry Christmas to you and your family! Today every hour brings you Christmas Day lessons from Professor Denny and Teacher Anna.",
    emoji: "🎄",
    wish: "Merry Christmas!",
  },
  {
    id: "new-years-eve",
    date: "2026-12-31",
    label: "New Year's Eve Special",
    greeting: "Happy New Year! Today every hour brings you New Year's Eve lessons from Professor Denny and Teacher Anna.",
    emoji: "🎆",
    wish: "Happy New Year!",
    byHour: true,
  },
  {
    id: "new-years-day",
    date: "2027-01-01",
    label: "New Year's Day Special",
    greeting: "Happy New Year to you and your family! Today every hour brings you New Year's Day lessons from Professor Denny and Teacher Anna.",
    emoji: "🎆",
    wish: "Happy New Year!",
    byHour: true,
  },
];

/** The special of a station day, or null on a normal day. The middle of the day gives its date in every station zone. */
export function specialOfDay(dayIndex: number, epochUTCms: number): Special | null {
  const date = new Date(epochUTCms + dayIndex * 86_400_000 + 43_200_000).toISOString().slice(0, 10);
  return SPECIALS.find((s) => s.date === date) ?? null;
}

const CHOIR = "Professor Denny English Radio Choir";
/** The station's own gospel carols (owner request, 24 Dec 2026): full songs, original arrangements of traditional
 * public-domain carols. Uploaded as Music bed under these names; each list airs only on its own day. */
export const SPECIAL_SONGS: Readonly<Record<"christmas-eve" | "christmas-day", readonly string[]>> = {
  "christmas-eve": [
    "God Rest Ye Merry Gentlemen (Joy)", "Silent Night (Peace)", "Joy to the World (Joy)", "Hark The Herald Angels Sing (Glory)",
    "O Come All Ye Faithful (Worship)", "Angels We Have Heard on High (Gloria)", "Away in a Manger (Peace)", "O Holy Night (Hope)",
  ],
  "christmas-day": [
    "Go Tell It on the Mountain (Good News)", "The First Noel (Good News)", "We Three Kings (Worship)", "O Little Town of Bethlehem (Peace)",
    "What Child Is This (Wonder)", "It Came Upon the Midnight Clear (Peace)", "Come Thou Long Expected Jesus (Hope)", "Mary Had a Baby (Joy)",
  ],
};
const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const SONGS = new Map(
  SPECIALS.flatMap((special) => (special.id === "christmas-eve" || special.id === "christmas-day" ? SPECIAL_SONGS[special.id] : []).map((name) => [letters(name + CHOIR), { special, title: `${name} ${CHOIR}` }] as const)),
);

/** The choir song a file holds, with the exact title listeners see; null for everything else. The day comes from the song
 * itself, so a copy filed under another day still airs only on its own. */
export function songOfTitle(title: string): { special: Special; title: string } | null {
  const key = letters(title.replace(/\.(mp3|m4a|wav|ogg|aac)$/i, "")).replace(/^musicbed/, "").replace(/^(?:christmas)?christmas(?:eve|day)/, "");
  return SONGS.get(key) ?? null;
}

/** The special an item was made for, from its file name: "Christmas-ChristmasEve-…", "Phrase-Christmas-ChristmasDay-…", "NewYear-DEC31-…".
 * Such an item airs only on that date, and never counts for a normal week. */
export function specialOfTitle(title: string): Special | null {
  const song = songOfTitle(title);
  if (song) return song.special;
  const name = letters(title);
  const found = /^(?:stationid|phrase|musicbed)?christmaschristmas(eve|day)/.exec(name);
  if (found) return SPECIALS.find((s) => s.id === `christmas-${found[1]}`) ?? null;
  // "NewYear-DEC31-Beginner-…", "NewYear-JAN1-…", and the fillers "Station-ID-NewYear-NewYearsEve-01", "Quote-NewYear-NewYearsDay-…".
  const newYear = /^newyear(dec31|jan1)(?:beginner|elementary|intermediate|advanced)/.exec(name) ?? /^(?:stationid|phrase|quote)newyearnewyears(eve|day)/.exec(name);
  if (!newYear) return null;
  const id = newYear[1] === "dec31" || newYear[1] === "eve" ? "new-years-eve" : "new-years-day";
  return SPECIALS.find((s) => s.id === id) ?? null;
}

/** Whether an item may air on a day: a special's items only on their own date, normal items by their usual rules. */
export function specialFits(title: string, special: Special | null): boolean {
  const own = specialOfTitle(title);
  return own === null || own.id === special?.id;
}

/** The carol of a special's lesson without its level: the same city and carol exist at all four levels, and sound alike to
 * someone who listens through the hours (§22). */
export function storyOfTitle(title: string): string {
  return letters(title.replace(/\.(mp3|m4a|wav|ogg|aac)$/i, "")).replace(/^christmaschristmas(?:eve|day)(?:beginner|elementary|intermediate|advanced)/, "");
}
