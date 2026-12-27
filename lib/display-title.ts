// The title listeners see (CLAUDE.md §23): "Christmas-ChristmasEve-Beginner-Texas-Away-in-a-Manger" →
// "Christmas Eve — Beginner — Texas — Away in a Manger". Pure and display only: matching, transcripts, scheduling and
// specials keep using the stored title, so never save what this returns and never compare with it.

import { songOfTitle } from "./specials.ts";

const SEPARATOR = " — ";

const LEVEL_WORDS = new Set(["beginner", "elementary", "intermediate", "advanced"]);
const DAY_WORDS = new Set(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]);
/** Lower case in the middle of a title. Little adverbs of phrasal verbs (up, out, off) keep their capital: "Hang Out". */
const SMALL_WORDS = new Set(["a", "an", "the", "and", "but", "or", "nor", "for", "of", "in", "on", "at", "to", "by", "from", "with", "as", "vs", "via", "into", "em"]);
const ARTICLES = new Set(["a", "an", "the"]);
/** Words with one fixed spelling, whatever the file name has. */
const FIXED_WORDS: Readonly<Record<string, string>> = {
  ai: "AI", diy: "DIY", dc: "DC", nyc: "NYC", ielts: "IELTS", toefl: "TOEFL", tv: "TV", usa: "USA", id: "ID", bbq: "BBQ", airport: "Airport", yall: "Y'all", fixin: "Fixin'",
};
/** Names written as one word in file names. */
const JOINED_NAMES: Readonly<Record<string, string>> = {
  washingtondc: "Washington DC", newyorkcity: "New York City", newyork: "New York", losangeles: "Los Angeles", sanfrancisco: "San Francisco",
  christmaseve: "Christmas Eve", christmasday: "Christmas Day", falaemcena: "Fala em Cena", topup: "TopUp",
};
/** Places that open a special's lesson title or a phrase's name, as whole words. */
const PLACES: ReadonlyArray<readonly [words: readonly string[], name: string]> = [
  [["washington", "dc"], "Washington DC"],
  [["new", "york", "city"], "New York City"],
  [["florida"], "Florida"],
  [["texas"], "Texas"],
  [["california"], "California"],
  [["oklahoma"], "Oklahoma"],
];
const PLACE_CODES: Readonly<Record<string, string>> = { NYC: "New York City", DC: "Washington DC", FL: "Florida", TX: "Texas", CA: "California", OK: "Oklahoma" };

/** "Away-in-a-Manger" → words. Names written as one word are opened up: "NewYorkCity", "KeepGoing". */
function wordsOf(title: string): string[] {
  return title
    .replace(/\.(mp3|m4a|wav|ogg|aac)$/i, "")
    .split(/[\s_\-‐-―]+/)
    .filter(Boolean)
    .flatMap((w) => (JOINED_NAMES[w.toLowerCase()] ?? w).split(" "))
    .flatMap((w) => (/^(Mc|Mac|O')[A-Z]/.test(w) || w === "TopUp" ? [w] : w.replace(/([a-z])([A-Z][a-z])/g, "$1 $2").split(" ")))
    // A file name has no apostrophe: "Colt-s-Ranch" is "Colt's Ranch".
    .reduce<string[]>((out, w) => (w === "s" && out.length > 0 ? [...out.slice(0, -1), `${out[out.length - 1]}'s`] : [...out, w]), []);
}

function capital(word: string): string {
  const fixed = FIXED_WORDS[word.toLowerCase()];
  if (fixed) return fixed;
  const i = word.search(/\p{L}/u);
  // A number's ending stays small ("90s", "21st").
  return i < 0 || /^\d/.test(word) ? word : word.slice(0, i) + word.charAt(i).toUpperCase() + word.slice(i + 1);
}

/** Title case: small words are lower case in the middle, never at the start or the end. */
function titleCase(words: readonly string[]): string {
  return words
    .map((w, i) => {
      const low = w.toLowerCase();
      const middle = i > 0 && i < words.length - 1 && !/[:.!?]$/.test(words[i - 1]!);
      // "the A Train": a letter used as a name keeps its capital.
      const name = low === "a" && ARTICLES.has(words[i - 1]?.toLowerCase() ?? "");
      return middle && SMALL_WORDS.has(low) && !name ? low : capital(w);
    })
    .join(" ");
}

const isDay = (w: string | undefined) => w !== undefined && DAY_WORDS.has(w.toLowerCase());
/** Filing codes that mean nothing to a listener: Week2, TopUp, R8. */
const isCode = (w: string | undefined) => w !== undefined && /^(week\d+|topup|r\d+)$/i.test(w);
const isViral = (w: string | undefined) => w?.toLowerCase() === "viral";

/** The clean title of any audio, for listeners. Works on every upload by its file name; an unknown pattern simply gets
 * spaces and title case. Running it on its own result changes nothing. */
export function displayTitle(title: string): string {
  const song = songOfTitle(title);
  if (song) return song.title; // a choir song: exactly the owner's title, never "Music Bed" (§22)
  let words = wordsOf(title);
  if (words.length === 0) return title;
  // A name written entirely in capitals or small letters says nothing about its capitals.
  if (words.length > 2 && words.every((w) => w === w.toUpperCase())) words = words.map((w) => w.toLowerCase());
  const parts: string[] = [];
  let i = 0;
  const low = (k: number) => words[k]?.toLowerCase();
  const starts = (...expected: string[]) => expected.every((e, k) => low(i + k) === e);

  let filler = true;
  if (starts("station", "id")) { parts.push("Station ID"); i += 2; }
  else if (starts("phrase", "of", "the") && ["day", "hour"].includes(low(i + 3) ?? "")) { parts.push("Phrase of the Day"); i += 4; }
  else if (starts("phrase") && words.length > 1) { parts.push("Phrase of the Day"); i += 1; }
  else if (starts("music", "bed")) { i += 2; } // the words "Music Bed" are never shown (§24)
  else filler = false;
  const isPhrase = parts[0] === "Phrase of the Day";

  if (starts("christmas", "christmas")) i += 1;
  let special = false;
  if (starts("christmas", "eve") || starts("christmas", "day")) {
    // "Christmas Day in Boston" is a title of its own; the special's files go on with a level, a number or (fillers) a name.
    if (filler || i > 0 || words.length === 2 || LEVEL_WORDS.has(low(i + 2) ?? "")) {
      parts.push(`Christmas ${capital(words[i + 1]!)}`);
      i += 2;
      special = true;
    }
  }
  // New Year (§22): "NewYear-DEC31-Beginner-…", "Station-ID-NewYear-NewYearsEve-01", and the clean title itself.
  const newYear = starts("new", "year", "dec31") ? ["Eve", 3] : starts("new", "year", "jan1") ? ["Day", 3]
    : starts("new", "year", "new", "years", "eve") ? ["Eve", 5] : starts("new", "year", "new", "years", "day") ? ["Day", 5]
    : (filler || LEVEL_WORDS.has(low(i + 3) ?? "")) && starts("new", "year's", "eve") ? ["Eve", 3]
    : (filler || LEVEL_WORDS.has(low(i + 3) ?? "")) && starts("new", "year's", "day") ? ["Day", 3] : null;
  if (newYear) {
    parts.push(`New Year's ${newYear[0]}`);
    i += Number(newYear[1]);
    special = true;
  }
  // "Beginner — …", but not "Advanced" as the only word.
  if (!filler && LEVEL_WORDS.has(low(i) ?? "") && i < words.length - 1) parts.push(capital(words[i++]!.toLowerCase()));

  // Filing words before the name itself: weeks, top-ups and rounds, with the weekday next to them.
  let viral = false;
  for (let code = false; i < words.length - 1; i++) {
    if (isCode(words[i])) code = true;
    else if (isViral(words[i])) { viral = true; code = false; }
    else if (isDay(words[i]) && (code || isCode(words[i + 1]) || isViral(words[i + 1]) || (filler && /^\d{1,2}$/.test(words[i + 1]!)))) code = false;
    else break;
  }
  if (viral && !filler) parts.push("Viral");
  if (filler && /^\d{1,2}$/.test(words[i] ?? "")) i += 1;

  let end = words.length;
  // Phrases have no level (§13): an old file name may still end with one.
  if (isPhrase && end - i > 1 && LEVEL_WORDS.has(low(end - 1) ?? "")) end -= 1;
  if (isPhrase || special) {
    const place = PLACES.find(([p]) => p.every((w, k) => low(i + k) === w) && i + p.length < end);
    const code = isPhrase && i + 1 < end ? PLACE_CODES[words[i]!] : undefined;
    if (place) { parts.push(place[1]); i += place[0].length; }
    else if (code) { parts.push(code); i += 1; }
  }
  const name = titleCase(words.slice(i, end));
  if (name) parts.push(name);
  return parts.join(SEPARATOR);
}
