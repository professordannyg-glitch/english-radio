"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileUp, Languages } from "lucide-react";
import { finishImport, knownPortuguese, saveImportedLesson } from "@/app/studio/transcripts/import-actions";
import { ImportWorker, lessonSound, openTranslator, translatorStatus } from "@/components/studio/import-jobs";
import { Button } from "@/components/ui/button";
import { LEVEL_STYLE } from "@/lib/level-style";
import { LESSONS_PER_LEVEL_DAY, LEVEL_DAY_MIN_SEC, LEVEL_LABELS, WEEKDAY_LABELS, type AssetInfo, type Week } from "@/lib/scheduler";
import type { ScriptLesson } from "@/lib/script-split";
import { lookupTexts, memoryKey, translateLine } from "@/lib/script-translate";
import type { LibraryLesson } from "@/lib/transcript-import";
import { cn } from "@/lib/utils";
import { LENGTH_ERROR_MAX } from "@/lib/voice-align";
import { SKIP, cellCounts, lessonOptions, lessonsWithoutScript, matchScripts, openQuestions, readinessAfter, type ImportRow } from "@/lib/week-import";
import { missingMinutes, totalMinutes, weekReadiness, type TranscriptFacts } from "@/lib/weeks";

interface Props {
  week: Week;
  /** The week's lessons, with their audio address. */
  lessons: (LibraryLesson & { url: string })[];
  /** Everything of the week that counts for Ready / Not Ready. */
  assets: AssetInfo[];
  facts: [id: string, facts: TranscriptFacts][];
}
interface Found {
  file: string;
  lessons: ScriptLesson[];
  warnings: string[];
}
type State = { done: "saved" | "kept"; doubts: number; note?: string } | { done: "failed"; note: string };

const FIELD = "h-9 max-w-full rounded-lg border border-border bg-background px-2 text-xs";
const KEYS_AT_ONCE = 15_000;

/** Reads the owner's script PDFs, shows what would happen, and only then imports them lesson by lesson (§21). */
export function WeekImporter({ week, lessons, assets, facts: factList }: Props) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const stopRef = useRef(false);
  const [found, setFound] = useState<Found[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [again, setAgain] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [states, setStates] = useState<Record<string, State>>({});
  const [progress, setProgress] = useState<{ at: number; of: number } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [translator, setTranslator] = useState<Awaited<ReturnType<typeof translatorStatus>> | null>(null);

  useEffect(() => {
    void translatorStatus().then(setTranslator);
  }, []);
  // Closing the page stops the import (what is saved stays saved), so the browser asks first.
  const importing = progress !== null;
  useEffect(() => {
    if (!importing) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [importing]);
  useEffect(() => () => void (stopRef.current = true), []);

  const facts = useMemo(() => new Map(factList), [factList]);
  const sourceOf = useMemo(() => new Map(found.flatMap((f) => f.lessons.map((l) => [l, f.file] as const))), [found]);
  const rows = useMemo(() => matchScripts(found.flatMap((f) => f.lessons), lessons, week, choices), [found, lessons, week, choices]);
  const byId = useMemo(() => new Map(lessons.map((l) => [l.id, l])), [lessons]);

  const matched = rows.filter((r) => r.status === "matched");
  const todo = matched.filter((r) => !facts.has(r.assetId!) || again.has(r.assetId!));
  const questions = openQuestions(rows);
  const missing = rows.filter((r) => r.status === "missing");
  const otherWeek = rows.filter((r) => r.status === "other-week");
  const noScript = lessonsWithoutScript(rows, lessons, week, facts);
  const now = useMemo(() => weekReadiness(week, assets, facts), [week, assets, facts]);
  const after = readinessAfter(week, assets, facts, todo.map((r) => r.assetId!));

  const read = async (files: FileList | null) => {
    if (!files?.length) return;
    setMessage(null);
    setProblems([]);
    const worker = new ImportWorker();
    const list: Found[] = [];
    const bad: string[] = [];
    for (const [i, file] of [...files].entries()) {
      setBusy(`Reading ${file.name} (${i + 1} of ${files.length})…`);
      try {
        const result = await worker.readPdf(await file.arrayBuffer());
        if (result.lessons.length === 0) bad.push(`${file.name}: no lesson scripts in it (a catalogue, for example). It was left out.`);
        else list.push({ file: file.name, lessons: result.lessons, warnings: result.warnings });
      } catch (error) {
        bad.push(`${file.name}: ${error instanceof Error ? error.message : "it couldn't be read."}`);
      }
    }
    worker.close();
    // A PDF read again replaces its earlier reading.
    setFound((old) => [...old.filter((f) => !list.some((n) => n.file === f.file)), ...list]);
    setProblems(bad);
    setStates({});
    setBusy(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const run = async () => {
    const redo = todo.filter((r) => facts.has(r.assetId!)).length;
    if (redo && !window.confirm(`${redo} ${redo === 1 ? "lesson already has" : "lessons already have"} a transcript. Replace ${redo === 1 ? "it" : "them"}? The sync has to be approved again.`)) return;
    stopRef.current = false;
    setMessage(null);
    setStates({});
    setProgress({ at: 0, of: todo.length });
    const worker = new ImportWorker();
    let translate: Awaited<ReturnType<typeof openTranslator>> | null = null;
    let saved = 0;
    let failed = 0;
    try {
      // First thing after the click: the browser only downloads its language pack right after one.
      if (translator !== "unavailable") {
        setBusy("Opening the browser's translator…");
        translate = await openTranslator((share) => setBusy(`Downloading the browser's free Portuguese pack: ${Math.round(share * 100)}%`));
        setTranslator("available");
      }
      setBusy("Looking for sentences that are already translated…");
      const texts = [...lookupTexts(todo.flatMap((r) => r.script.lines.map((l) => l.en)))];
      const memory = new Map<string, string>();
      for (let i = 0; i < texts.length; i += KEYS_AT_ONCE) {
        const part = texts.slice(i, i + KEYS_AT_ONCE);
        const known = await knownPortuguese(part.map(memoryKey));
        for (const t of part) if (known[memoryKey(t)]) memory.set(t, known[memoryKey(t)]!);
      }
      if (!translate && todo.some((r) => r.script.lines.some((l) => !memory.has(l.en)))) {
        throw new Error("Nothing was saved: these scripts have new sentences, and this browser can't translate. Open the Studio in Microsoft Edge or Google Chrome on a computer.");
      }
      const toPortuguese = async (text: string) => {
        const pt = await translate!.translate(text);
        memory.set(text, pt);
        return pt;
      };

      for (const [i, row] of todo.entries()) {
        if (stopRef.current) break;
        const asset = byId.get(row.assetId!)!;
        setProgress({ at: i, of: todo.length });
        setBusy(`${i + 1} of ${todo.length}: ${row.script.title}`);
        const save = async (): Promise<State> => {
          const sound = lessonSound(asset.url).then((pcm) => worker.align(row.script.lines, pcm));
          sound.catch(() => {}); // reported below, after the translation
          const pt: string[] = [];
          for (const l of row.script.lines) pt.push((await translateLine(l.en, memory, toPortuguese)).pt);
          const timed = await sound;
          if (!timed) return { done: "failed", note: "The script doesn't fit this audio. Is it the right MP3?" };
          const otherAudio = timed.lengthError > LENGTH_ERROR_MAX;
          const res = await saveImportedLesson({
            assetId: asset.id, url: asset.url, week, source: sourceOf.get(row.script) ?? "PDF", title: row.script.title, replace: again.has(asset.id),
            lines: row.script.lines.map((l, k) => ({
              speaker: l.speaker, en: l.en, pt: pt[k]!, pause: l.pause, startSec: timed.lines[k]!.startSec,
              why: [...(k === 0 && otherAudio ? ["the whole script may belong to another recording"] : []), ...timed.lines[k]!.doubts],
              options: timed.lines[k]!.options,
            })),
          });
          if (!res.ok) return { done: "failed", note: res.error };
          return {
            done: res.saved ? "saved" : "kept",
            doubts: timed.lines.filter((l) => l.doubts.length).length,
            ...(otherAudio ? { note: "The line lengths don't match well: check that this is the right MP3." } : {}),
          };
        };
        const state = await save().catch((error: unknown): State => ({ done: "failed", note: error instanceof Error ? error.message : "It didn't work." }));
        if (state.done === "saved") saved++;
        if (state.done === "failed") failed++;
        setStates((s) => ({ ...s, [row.key]: state }));
      }
      setMessage({
        ok: failed === 0,
        text: `${saved} ${saved === 1 ? "transcript" : "transcripts"} saved${failed ? `, ${failed} not saved (see the list)` : ""}${stopRef.current ? ". Stopped: import again to continue" : ""}. Next: listen and approve the sync of each lesson below.`,
      });
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : "That didn't work. Check your connection and try again." });
    } finally {
      translate?.destroy();
      worker.close();
      setBusy("Updating the week…");
      setAgain(new Set());
      await finishImport().catch(() => {});
      router.refresh();
      setBusy(null);
      setProgress(null);
    }
  };

  return (
    <section aria-labelledby="import-heading" className="mt-6 rounded-2xl border border-border bg-surface p-5 sm:p-6">
      <h2 id="import-heading" className="text-lg font-semibold tracking-tight">
        Import scripts for Week {week}
      </h2>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        Choose the whole-week PDF, or one PDF per day. You get a report first; nothing is saved until you click Import transcripts. Keep this page open while it works.
      </p>
      <p className={cn("mt-3 flex items-center gap-2 text-xs", translator === "unavailable" ? "text-destructive" : "text-muted-foreground")}>
        <Languages className="size-4 shrink-0" aria-hidden />
        {translator === null
          ? "Checking the browser's translator…"
          : translator === "unavailable"
            ? "This browser can't translate. Open the Studio in Microsoft Edge or Google Chrome on a computer."
            : translator === "available"
              ? "Free translator ready (it works inside this browser)."
              : "The first import downloads the browser's own free Portuguese pack. It happens once."}
      </p>

      <input ref={fileRef} type="file" accept="application/pdf,.pdf" multiple className="sr-only" id="script-pdfs" aria-label="Script PDFs" onChange={(e) => void read(e.target.files)} />
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy !== null} onClick={() => fileRef.current?.click()}>
          <FileUp aria-hidden /> Choose script PDFs
        </Button>
        {rows.length ? (
          <Button type="button" disabled={busy !== null || questions > 0 || todo.length === 0} onClick={() => void run()}>
            Import transcripts{todo.length ? ` (${todo.length})` : ""}
          </Button>
        ) : null}
        {importing ? (
          <Button type="button" variant="outline" onClick={() => (stopRef.current = true)}>
            Stop after this lesson
          </Button>
        ) : null}
      </div>

      {busy ? (
        <div role="status" className="mt-4 text-sm">
          <p>{busy}</p>
          {progress ? <progress className="mt-2 h-2 w-full max-w-md accent-cyan" value={progress.at} max={progress.of} aria-label="Import progress" /> : null}
        </div>
      ) : null}
      {message ? (
        <p role={message.ok ? "status" : "alert"} className={cn("mt-4 text-sm", message.ok ? "text-emerald-300" : "text-destructive")}>
          {message.text}
        </p>
      ) : null}
      {problems.length ? (
        <ul role="alert" className="mt-4 list-disc pl-5 text-sm text-destructive">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}

      {rows.length ? (
        <div className="mt-6">
          <h3 className="font-semibold">Report before saving</h3>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
            {[
              ["Lessons found", rows.length, false],
              ["Matched", matched.length, false],
              ["You must choose", questions, questions > 0],
              ["Not in the Library", missing.length, missing.length > 0],
              ["Lessons without a script", noScript.length, noScript.length > 0],
            ].map(([label, n, bad]) => (
              <div key={String(label)} className="rounded-xl border border-border p-3">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className={cn("mt-1 text-xl font-semibold tabular-nums", bad && "text-destructive")}>{n}</dd>
              </div>
            ))}
          </dl>
          {questions ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              Nothing can be saved yet: choose the right lesson for each title marked &ldquo;choose&rdquo;, or skip it.
            </p>
          ) : null}
          {otherWeek.length ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {otherWeek.length} {otherWeek.length === 1 ? "script says" : "scripts say"} Week {[...new Set(otherWeek.map((r) => r.script.week))].join(", ")}, not Week {week}. They are left out. Pick the right week above.
            </p>
          ) : null}
          {found.flatMap((f) => f.warnings.map((w) => `${f.file}: ${w}`)).slice(0, 10).map((w) => (
            <p key={w} className="mt-2 text-xs text-amber">
              {w}
            </p>
          ))}

          <p className={cn("mt-4 text-sm font-semibold", after.ready ? "text-emerald-300" : "text-destructive")}>
            Week {week} now: {now.ready ? "Ready" : "Not Ready"}. After importing and approving every sync: {after.ready ? "Ready" : "Not Ready"}.
          </p>
          <div className="mt-3 max-h-96 overflow-auto rounded-xl border border-border">
            <table className="w-full min-w-[44rem] text-left text-xs tabular-nums">
              <caption className="sr-only">Scripts and minutes for each day and level</caption>
              <thead className="sticky top-0 bg-surface text-muted-foreground">
                <tr>
                  {["Day", "Level", "Scripts matched", "Lessons", `Minutes (of ${LEVEL_DAY_MIN_SEC / 60})`, "After import", "Still missing"].map((h) => (
                    <th key={h} scope="col" className="px-3 py-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {after.cells.map((c) => {
                  const n = cellCounts(rows, c.weekday, c.level);
                  return (
                    <tr key={`${c.weekday}-${c.level}`} className="border-t border-border">
                      <th scope="row" className="px-3 py-2 font-medium">
                        {WEEKDAY_LABELS[c.weekday]}
                      </th>
                      <td className={cn("px-3 py-2 font-semibold", LEVEL_STYLE[c.level].text)}>{LEVEL_LABELS[c.level]}</td>
                      <td className={cn("px-3 py-2", n.matched < n.found && "text-destructive")}>
                        {n.matched} of {n.found}
                      </td>
                      <td className={cn("px-3 py-2", c.count < LESSONS_PER_LEVEL_DAY && "text-destructive")}>{c.count}</td>
                      <td className={cn("px-3 py-2", c.missingSec > 0 && "text-destructive")}>
                        {totalMinutes(c.haveSec).toFixed(1)}
                        {c.missingSec > 0 ? ` (${missingMinutes(c.missingSec)} min missing)` : ""}
                      </td>
                      <td className={cn("px-3 py-2 font-semibold", c.ready ? "text-emerald-300" : "text-destructive")}>{c.ready ? "Ready" : "Not Ready"}</td>
                      <td className={cn("px-3 py-2", c.missing.length ? "text-destructive" : "text-muted-foreground")}>{c.missing.join(", ") || "Nothing"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <details className="mt-4" open={rows.length <= 60 || questions > 0}>
            <summary className="cursor-pointer text-sm font-semibold">Every script ({rows.length})</summary>
            <ul className="mt-3 max-h-[32rem] divide-y divide-border overflow-y-auto rounded-xl border border-border">
              {[...rows].sort((a, b) => order(a) - order(b)).map((row) => (
                <li key={row.key} className="px-4 py-3 text-sm">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="min-w-0 flex-1 basis-60 font-medium">{row.script.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {row.script.weekday ? WEEKDAY_LABELS[row.script.weekday] : "No day in the PDF"} · {LEVEL_LABELS[row.script.level]} · {row.script.lines.length} lines
                    </span>
                    <RowStatus row={row} state={states[row.key]} />
                  </div>
                  {row.assetId ? <p className="mt-1 text-xs text-muted-foreground">Library: {byId.get(row.assetId)?.title}</p> : null}
                  {row.reason ? <p className={cn("mt-1 text-xs", row.status === "choose" || row.status === "missing" ? "text-destructive" : "text-muted-foreground")}>{row.reason}</p> : null}
                  {row.status === "choose" || row.status === "missing" || choices[row.key] ? (
                    <select
                      className={cn(FIELD, "mt-2")}
                      aria-label={`Lesson for ${row.script.title}`}
                      disabled={busy !== null}
                      value={choices[row.key] ?? ""}
                      onChange={(e) => setChoices((c) => ({ ...c, [row.key]: e.target.value }))}
                    >
                      <option value="">Choose the lesson…</option>
                      <option value={SKIP}>Skip: don&apos;t import this script</option>
                      {lessonOptions(row, lessons, week).map((o) => (
                        <option key={o.id} value={o.id}>
                          {row.candidates.some((c) => c.id === o.id) ? "★ " : ""}
                          {o.title}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  {row.assetId && facts.has(row.assetId) && !states[row.key] ? (
                    <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        disabled={busy !== null}
                        checked={again.has(row.assetId)}
                        onChange={(e) =>
                          setAgain((old) => {
                            const next = new Set(old);
                            if (e.target.checked) next.add(row.assetId!);
                            else next.delete(row.assetId!);
                            return next;
                          })
                        }
                      />
                      Already has a transcript, which is kept. Tick to do it again.
                    </label>
                  ) : null}
                </li>
              ))}
            </ul>
          </details>
          {noScript.length ? (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-semibold text-destructive">Lessons of Week {week} without a script ({noScript.length})</summary>
              <ul className="mt-2 max-h-60 list-disc overflow-y-auto pl-5 text-xs text-muted-foreground">
                {noScript.map((l) => (
                  <li key={l.id}>
                    {l.title}
                    {l.level ? ` · ${LEVEL_LABELS[l.level]}` : ""}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
      {lessons.length === 0 ? (
        <p className="mt-4 text-sm text-destructive">
          Week {week} has no lessons yet.{" "}
          <Link href={`/studio/library?week=${week}`} className="underline">
            Upload the MP3s in the Library first
          </Link>
          .
        </p>
      ) : null}
    </section>
  );
}

const ORDER: Record<ImportRow["status"], number> = { choose: 0, missing: 1, "other-week": 2, matched: 3, skipped: 4 };
const order = (r: ImportRow) => ORDER[r.status];

function RowStatus({ row, state }: { row: ImportRow; state: State | undefined }) {
  const [text, tone] = state
    ? state.done === "failed"
      ? [`Not saved: ${state.note}`, "text-destructive"]
      : state.done === "kept"
        ? ["Already there, kept", "text-muted-foreground"]
        : [`Saved, ${state.doubts} ${state.doubts === 1 ? "line" : "lines"} to check${state.note ? `. ${state.note}` : ""}`, state.note ? "text-amber" : "text-emerald-300"]
    : {
        matched: ["Matched", "text-emerald-300"] as const,
        choose: ["Choose", "text-destructive"] as const,
        missing: ["Not in the Library", "text-destructive"] as const,
        "other-week": ["Other week", "text-destructive"] as const,
        skipped: ["Skipped", "text-muted-foreground"] as const,
      }[row.status];
  return <span className={cn("text-xs font-semibold", tone)}>{text}</span>;
}
