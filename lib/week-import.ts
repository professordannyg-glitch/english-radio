// Week import in the Studio (CLAUDE.md §21): which script belongs to which uploaded lesson, and what the week will look like.
// Pure: no DB, no network. Nothing is guessed: anything that isn't the same title, level, day and week is a question to the owner.
import { WEEKDAYS, WEEKDAY_LABELS, LEVEL_LABELS, dayFits, type AssetInfo, type Level, type Week, type Weekday } from "./scheduler.ts";
import type { ScriptLesson } from "./script-split.ts";
import { matchLessons, type ImportLesson, type LibraryLesson } from "./transcript-import.ts";
import { weekReadiness, type TranscriptFacts, type WeekReadiness } from "./weeks.ts";

export interface ImportCandidate {
  id: string;
  title: string;
}

export interface ImportRow {
  /** Stable name of this script in the report. */
  key: string;
  script: ScriptLesson;
  /**
   * matched = exactly one uploaded lesson has this title, level, day and week; choose = the owner must pick;
   * missing = no uploaded lesson looks like it; other-week = the PDF says another week; skipped = the owner left it out.
   */
  status: "matched" | "choose" | "missing" | "other-week" | "skipped";
  assetId: string | null;
  candidates: ImportCandidate[];
  reason: string;
}

export const SKIP = "skip";
export type ImportChoices = Readonly<Record<string, string>>;

const asImport = (s: ScriptLesson): ImportLesson => ({ pdfTitle: s.title, audio: s.audio, lines: s.lines.map((l) => ({ speaker: l.speaker, en: l.en, pt: "-", pause: l.pause })) });

/** The same script found twice (a day's PDF and the week's PDF) counts once. */
export function uniqueScripts(scripts: readonly ScriptLesson[]): ScriptLesson[] {
  const seen = new Set<string>();
  return scripts.filter((s) => {
    const id = JSON.stringify([s.level, s.weekday, s.week, s.title.toLowerCase(), s.lines.map((l) => l.en)]);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function matchScripts(found: readonly ScriptLesson[], library: readonly LibraryLesson[], week: Week, choices: ImportChoices = {}): ImportRow[] {
  const scripts = uniqueScripts(found);
  const inWeek = library.filter((a) => a.kind === "lesson" && a.week === week);
  const names = new Map<string, number>();
  const rows: ImportRow[] = scripts.map((script) => {
    const base = `${script.weekday ?? "?"}|${script.level}|${script.title}`;
    const n = (names.get(base) ?? 0) + 1;
    names.set(base, n);
    return { key: n > 1 ? `${base}|${n}` : base, script, status: "missing", assetId: null, candidates: [], reason: "" };
  });

  const groups = new Map<string, ImportRow[]>();
  for (const row of rows) {
    const s = row.script;
    if (s.week !== null && s.week !== week) {
      row.status = "other-week";
      row.reason = `The PDF says Week ${s.week}, not Week ${week}.`;
      continue;
    }
    const g = `${s.level}|${s.weekday}`;
    groups.set(g, [...(groups.get(g) ?? []), row]);
  }
  for (const group of groups.values()) {
    const { level, weekday } = group[0]!.script;
    const lessons = group.map((r) => asImport(r.script));
    const tries = (weekday ? [weekday] : WEEKDAYS).map((d) => matchLessons({ source: "", level, weekday: d, week, lessons }, inWeek));
    group.forEach((row, i) => {
      const exact = new Map<string, ImportCandidate>();
      const close = new Map<string, ImportCandidate>();
      for (const results of tries) {
        const r = results[i]!;
        if (r.status === "matched") (r.method === "fuzzy" ? close : exact).set(r.asset.id, r.asset);
        if (r.status === "ambiguous") for (const c of r.candidates) close.set(c.asset.id, c.asset);
      }
      if (exact.size === 1 && close.size === 0) {
        row.status = "matched";
        row.assetId = [...exact.keys()][0]!;
        return;
      }
      row.candidates = [...exact.values(), ...close.values()].map(({ id, title }) => ({ id, title }));
      const where = `${LEVEL_LABELS[level]}${weekday ? `, ${WEEKDAY_LABELS[weekday]}` : ""}, Week ${week}`;
      row.status = row.candidates.length ? "choose" : "missing";
      row.reason = row.candidates.length > 1 ? "More than one uploaded lesson could be this one." : row.candidates.length ? "The title is similar, but not the same." : `No uploaded lesson with this title in ${where}.`;
    });
  }

  for (const row of rows) {
    const choice = choices[row.key];
    if (!choice || row.status === "other-week") continue;
    if (choice === SKIP) {
      row.status = "skipped";
      row.assetId = null;
      continue;
    }
    const asset = inWeek.find((a) => a.id === choice && a.level === row.script.level);
    if (!asset) continue;
    row.status = "matched";
    row.assetId = asset.id;
    row.reason = "Chosen by you.";
  }

  // One lesson never gets two scripts: every script that wants the same lesson becomes a question.
  const wanted = new Map<string, ImportRow[]>();
  for (const row of rows) if (row.status === "matched") wanted.set(row.assetId!, [...(wanted.get(row.assetId!) ?? []), row]);
  for (const [id, list] of wanted) {
    if (list.length < 2) continue;
    const asset = inWeek.find((a) => a.id === id)!;
    for (const row of list) {
      row.status = "choose";
      row.assetId = null;
      row.reason = "Two different scripts want this same lesson. Choose for one, skip the other.";
      if (!row.candidates.some((c) => c.id === id)) row.candidates.push({ id, title: asset.title });
    }
  }
  return rows;
}

/** Lessons the owner may pick for a script: same week and level; the ones on its day first. */
export function lessonOptions(row: ImportRow, library: readonly LibraryLesson[], week: Week): ImportCandidate[] {
  const { level, weekday } = row.script;
  const first = new Set(row.candidates.map((c) => c.id));
  const rank = (a: LibraryLesson) => (first.has(a.id) ? 0 : weekday && dayFits(a, weekday) ? 1 : 2);
  return library
    .filter((a) => a.kind === "lesson" && a.week === week && a.level === level)
    .sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title))
    .map(({ id, title }) => ({ id, title }));
}

/** Nothing may be saved while a question is open. */
export const openQuestions = (rows: readonly ImportRow[]) => rows.filter((r) => r.status === "choose").length;

/** Uploaded lessons of the week that still have no transcript and no script in the PDFs. */
export function lessonsWithoutScript(rows: readonly ImportRow[], library: readonly LibraryLesson[], week: Week, facts: ReadonlyMap<string, TranscriptFacts>): LibraryLesson[] {
  const used = new Set(rows.flatMap((r) => (r.assetId ? [r.assetId] : [])));
  return library.filter((a) => a.kind === "lesson" && a.week === week && a.days !== 0 && !used.has(a.id) && !facts.has(a.id));
}

/** The week's Ready / Not Ready if these lessons had a finished transcript with proven sync. */
export function readinessAfter(week: Week, assets: readonly AssetInfo[], facts: ReadonlyMap<string, TranscriptFacts>, imported: Iterable<string>): WeekReadiness {
  const next = new Map(facts);
  for (const id of imported) next.set(id, { portuguese: true, proven: true });
  return weekReadiness(week, assets, next);
}

/** Scripts found and matched for one day and level. */
export function cellCounts(rows: readonly ImportRow[], weekday: Weekday, level: Level) {
  const here = rows.filter((r) => r.script.level === level && r.script.weekday === weekday);
  return { found: here.length, matched: here.filter((r) => r.status === "matched").length };
}
