// Quote of the Hour (CLAUDE.md §24): what a quote file is, its level, and what listeners read. Pure.
// Also loaded by plain Node (deploy import): no imports with runtime code from here.

const QUOTE_LEVELS = ["beginner", "elementary", "intermediate", "advanced"] as const;
type QuoteLevel = (typeof QUOTE_LEVELS)[number];

const bare = (name: string) => name.replace(/^.*\//, "").replace(/\.(mp3|m4a|wav|ogg|aac)$/i, "");

/** "Quote-Beginner-Change-How-You-Look-Wayne-Dyer.mp3" → is a quote, for beginners. Null for every other file. */
export function quoteFile(fileName: string): { level: QuoteLevel | null } | null {
  const m = /^quote(?:[-_ ]of[-_ ]the[-_ ](?:hour|day))?[-_ ]+(?:new[-_ ]?year[-_ ]+new[-_ ]?years[-_ ]?(?:eve|day)[-_ ]+)?(?:(beginner|elementary|intermediate|advanced)[-_ ]+)?/i.exec(bare(fileName));
  return m ? { level: QUOTE_LEVELS.find((l) => l === m[1]?.toLowerCase()) ?? null } : null;
}

/** Authors of the owner's quotes, for a file whose own tags have no title: the end of its name is then the author. */
const AUTHORS = [
  "A. A. Milne", "A. D. Williams", "African Proverb", "Akin Olokun", "Alan Alda", "Albert Einstein", "Amelia Earhart", "Amit Ray", "Amy Leigh Mercree",
  "Andy Warhol", "Anthony D. Williams", "Aristotle", "Arnold Schwarzenegger", "Arthur Schopenhauer", "Bob Marley", "Brian Tracy", "Brooke Hampton", "Bryant McGill",
  "Buddha", "The Buddha", "Carl Gustav Jung", "Carl Jung", "Charles F. Glassman", "Charles R. Swindoll", "Chinese Proverb", "Dalai Lama", "Deepak Chopra", "Desmond Tutu", "Disha",
  "Earl Nightingale", "Eleanor Roosevelt", "Emma Watson", "Erin Hanson", "Geoffrey Chaucer", "Germany Kent", "Golda Meir", "Goldie Hawn", "Helen Keller", "Heraclitus", "Henry Ford",
  "Idil Ahmed", "Israelmore Ayivor", "James Baldwin", "Jane Lee Logan", "Jenni Young", "Jerry Corsten", "Jesse Owens", "John Cage", "John F. Kennedy", "John Lennon",
  "Juvy Ann", "Kanye West", "Ken Poirot", "Khalil Gibran", "Koi Fresco", "Lao Tzu", "Leon Brown", "Mahatma Gandhi", "Mandy Hale", "Marianne Williamson",
  "Mark Fischbach", "Martin Luther King Jr.", "Mary Anne Radmacher", "Maryam Hasnaa", "Maxine Hong Kingston", "Maya Angelou", "Michael Korda", "Michael Watson",
  "Mother Teresa", "Nelson Mandela", "Nick Hornby", "Nick Susi", "Nido Qubein", "Osho", "Oscar Wilde", "Pam Brown", "Paulo Coelho", "Peace Pilgrim", "Peter Drucker", "Protagoras",
  "Quincy Jones", "Rahma Djebbari", "Ralph Waldo Emerson", "Rania Naim", "Reyna Biddy", "Robert Frost", "Roy T. Bennett", "Rumi", "S. Ajna", "Shakespeare", "Socrates",
  "Squire Rushnell", "Stephen Covey", "Steve Maraboli", "Theodore Roosevelt", "Timber Hawkeye", "Tony Gaskins", "Traditional Proverb", "Unknown",
  "Washington Irving", "Wayne Dyer", "William W. Purkey", "Winston Churchill", "Zig Ziglar",
].sort((a, b) => b.length - a.length);
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** What listeners read for a quote: "Change How You Look — Wayne Dyer". The owner's files carry exactly that as their own
 * title; a file without tags gets it from its name. Never the word Quote, a level or anything else. */
export function quoteTitle(title: string): string {
  const rest = bare(title).replace(/^quote(?:[-_ ]of[-_ ]the[-_ ](?:hour|day))?[-_ ]+(?:new[-_ ]?year[-_ ]+new[-_ ]?years[-_ ]?(?:eve|day)[-_ ]+)?(?:(?:beginner|elementary|intermediate|advanced)[-_ ]+)?/i, "").trim();
  if (rest.includes(" — ")) return rest;
  const words = rest.split(/[\s_-]+/).filter(Boolean);
  const all = key(rest);
  const author = AUTHORS.find((a) => all.endsWith(` ${key(a)}`));
  if (!author) return words.join(" ");
  return `${words.slice(0, words.length - key(author).split(" ").length).join(" ")} — ${author}`;
}
