// Portuguese for imported scripts, free (CLAUDE.md §21). Sentences translated before are reused word for word; the rest goes to the
// translator built into the owner's browser (Edge/Chrome, on the computer itself). Pure: the translator is passed in.
// Teaching lines keep their English: "Word 1: kite." and "In Texas, people say: y'all." would teach nothing if fully translated.

export type Translate = (text: string) => Promise<string>;

/** Sentences of a line, punctuation and closing quotes included. "Mrs. Carter" and "D.C." stay in one piece. */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const m of text.matchAll(/(?:\.\.\.|[.!?])+["'’”)]*\s+/g)) {
    const end = m.index + m[0].length;
    const before = text.slice(from, m.index + 1);
    if (/(?:^|\s)(?:Mrs|Mr|Ms|Dr|St|Jr|Sr|vs|No|[A-Z])\.$/.test(before) || /^[a-z]/.test(text.slice(end))) continue;
    out.push(text.slice(from, end).trim());
    from = end;
  }
  if (from < text.length) out.push(text.slice(from).trim());
  return out.filter(Boolean);
}

/** Every sentence of finished transcripts whose English and Portuguese line up, for reuse. */
export function translationMemory(lines: Iterable<{ en: string; pt: string | null }>): Map<string, string> {
  const memory = new Map<string, string>();
  const whole = new Map<string, string>();
  for (const { en, pt } of lines) {
    if (!pt?.trim()) continue;
    whole.set(en, pt);
    const [a, b] = [sentencesOf(en), sentencesOf(pt)];
    if (a.length > 1 && a.length === b.length) a.forEach((s, i) => memory.set(s, b[i]!));
  }
  for (const [en, pt] of whole) memory.set(en, pt); // a whole line always wins over a piece of one
  return memory;
}

type Part = { keep: string } | { en: string };

/** Splits a teaching line into the parts to keep and the parts to translate. */
export function teachingParts(en: string): Part[] {
  const word = /^Word (\d+): ([^.:]{1,60})\.\s*(.*)$/.exec(en);
  if (word) return [{ keep: `Palavra ${word[1]}: ${word[2]}.` }, ...(word[3] ? [{ en: capital(word[3]) }] : [])];
  const say = /^In ([^,:]{2,40}), people say: ([^.]{1,60})\.\s*(.*)$/.exec(en);
  // The scripts print "…in the city Use it when…" without a full stop.
  if (say) return [{ en: `In ${say[1]}, people say:` }, { keep: `"${say[2]}".` }, ...(say[3] ? [{ en: capital(say[3].replace(/([^.!?"'])\s+(Use it )/g, "$1. $2")) }] : [])];
  const turn = /^Your turn\. (Say it|Complete it|Complete this|Complete|Fill in the blank): (.+)$/.exec(en);
  if (turn) return [{ keep: `Sua vez. ${turn[1] === "Say it" ? "Diga" : "Complete"}: "${turn[2]}"` }];
  const answer = /^The answer is: (.+)$/.exec(en);
  if (answer) return [{ keep: `A resposta é: "${answer[1]}"` }];
  return [{ en }];
}
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Names stay as they are on the radio, and the marks the script format uses never appear in a translation. */
export function tidyTranslation(en: string, pt: string): string {
  let out = pt.replace(/\s+/g, " ").replace(/\|/g, "/").replace(/\s+([,.;:!?])/g, "$1").trim();
  if (/Teacher Anna/.test(en)) out = out.replace(/\b(?:a )?(?:[Pp]rofessora|[Mm]estra) Ann?a\b/g, "Teacher Anna");
  if (/Professor Denny English Radio/.test(en) && !/Professor Denny English Radio/.test(out)) {
    out = out.replace(/(?:[Rr]ádio (?:de )?(?:[Ii]nglês|[Ii]nglesa) (?:do )?[Pp]rofessor Denny|[Pp]rofessor Denny (?:[Rr]ádio [Ii]nglês|[Rr]ádio em [Ii]nglês|English Rádio))/g, "Professor Denny English Radio");
  }
  return out;
}

export interface TranslatedLine {
  pt: string;
  /** True when a part was translated by the browser, not reused from a finished transcript. */
  machine: boolean;
}

/** One line in Portuguese. Neighbouring new sentences are translated together, so the translator sees the context. */
export async function translateLine(en: string, memory: ReadonlyMap<string, string>, translate: Translate): Promise<TranslatedLine> {
  const known = memory.get(en);
  if (known) return { pt: known, machine: false };
  let machine = false;
  const out: string[] = [];
  for (const part of teachingParts(en)) {
    if ("keep" in part) {
      out.push(part.keep);
      continue;
    }
    let open: string[] = [];
    const flush = async () => {
      if (!open.length) return;
      const text = open.join(" ");
      open = [];
      const pt = tidyTranslation(text, await translate(text));
      if (!pt) throw new Error(`No translation came back for "${text.slice(0, 60)}".`);
      machine = true;
      out.push(pt);
    };
    for (const s of memory.has(part.en) ? [part.en] : sentencesOf(part.en)) {
      const done = memory.get(s);
      if (done === undefined) open.push(s);
      else {
        await flush();
        out.push(done);
      }
    }
    await flush();
  }
  return { pt: out.join(" "), machine };
}

/** A short name for a sentence (53-bit hash), so thousands of them can be looked up without sending their text. */
export function memoryKey(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Everything of these lines worth looking up in the memory: whole lines, their translatable parts and sentences. */
export function lookupTexts(lines: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const en of lines) {
    out.add(en);
    for (const part of teachingParts(en)) {
      if ("keep" in part) continue;
      out.add(part.en);
      for (const s of sentencesOf(part.en)) out.add(s);
    }
  }
  return out;
}
