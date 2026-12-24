// Special days (CLAUDE.md §22): on a few dates the station plays only that day's own audio, whatever week is active.
// Pure: no DB, no Date.now(). Nothing is stored and nothing is deleted: the date alone turns a special on at 00:00
// station time and off again at the next 00:00, and the weeks (§19) never notice.
// Also loaded by plain Node (deploy import): no imports with runtime code from here.

export interface Special {
  id: "christmas-eve" | "christmas-day";
  /** Station date (America/Sao_Paulo). */
  date: string;
  label: string;
  greeting: string;
}

export const SPECIALS: readonly Special[] = [
  {
    id: "christmas-eve",
    date: "2026-12-24",
    label: "Christmas Eve Special",
    greeting: "Merry Christmas! Today every hour brings you Christmas lessons from Professor Denny and Teacher Anna.",
  },
  {
    id: "christmas-day",
    date: "2026-12-25",
    label: "Christmas Day Special",
    greeting: "Merry Christmas to you and your family! Today every hour brings you Christmas Day lessons from Professor Denny and Teacher Anna.",
  },
];

/** The special of a station day, or null on a normal day. The middle of the day gives its date in every station zone. */
export function specialOfDay(dayIndex: number, epochUTCms: number): Special | null {
  const date = new Date(epochUTCms + dayIndex * 86_400_000 + 43_200_000).toISOString().slice(0, 10);
  return SPECIALS.find((s) => s.date === date) ?? null;
}

/** The special an item was made for, from its file name: "Christmas-ChristmasEve-…", "Phrase-Christmas-ChristmasDay-…".
 * Such an item airs only on that date, and never counts for a normal week. */
export function specialOfTitle(title: string): Special | null {
  const name = title.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const found = /^(?:stationid|phrase|musicbed)?christmaschristmas(eve|day)/.exec(name);
  return found ? (SPECIALS.find((s) => s.id === `christmas-${found[1]}`) ?? null) : null;
}

/** Whether an item may air on a day: a special's items only on their own date, normal items by their usual rules. */
export function specialFits(title: string, special: Special | null): boolean {
  const own = specialOfTitle(title);
  return own === null || own.id === special?.id;
}
