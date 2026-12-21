"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Clock, FileUp, Save, Trash2 } from "lucide-react";
import { deleteTranscript, saveTranscript } from "@/app/studio/transcripts/actions";
import { Button } from "@/components/ui/button";
import { LEVEL_LABELS, formatDuration, type Level } from "@/lib/scheduler";
import { formatScript, formatTime, hasPortuguese, prepareTranscript } from "@/lib/transcript";
import { cn } from "@/lib/utils";

interface Props {
  lesson: { id: string; title: string; level: Level | null; durationSec: number; source: string; saved: boolean };
  className?: string;
}

const EXAMPLE = `[0:00 - 0:04] Denny: Welcome to Professor Denny English Radio! | Bem-vindo à Professor Denny English Radio!
Denny: Today we practise greetings. | Hoje vamos praticar cumprimentos.
[0:12] Anna: Good morning! How are you?
PT: Bom dia! Como você está?`;

/** Paste or upload a lesson's script, preview the timing, save. Timing is re-checked on the server. */
export function TranscriptEditor({ lesson, className }: Props) {
  const router = useRouter();
  const [text, setText] = useState(lesson.source);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const preview = useMemo(() => (text.trim() ? prepareTranscript(text, lesson.durationSec) : null), [text, lesson.durationSec]);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 400_000) {
      setResult({ ok: false, message: "That file is too big for a script (over 400 KB)." });
      return;
    }
    setText(await file.text());
    setResult(null);
  };

  const save = () =>
    startTransition(async () => {
      const res = await saveTranscript(lesson.id, text);
      setResult(res.ok ? { ok: true, message: res.message } : { ok: false, message: res.error });
      if (res.ok) router.refresh();
    });

  const remove = () => {
    if (!window.confirm(`Remove the transcript of "${lesson.title}"? Listeners will no longer see it.`)) return;
    startTransition(async () => {
      const res = await deleteTranscript(lesson.id);
      setResult(res.ok ? { ok: true, message: res.message } : { ok: false, message: res.error });
      if (res.ok) {
        setText("");
        router.refresh();
      }
    });
  };

  return (
    <section aria-labelledby="transcript-editor-heading" className={cn("rounded-2xl border border-border bg-surface p-5 sm:p-6", className)}>
      <h2 id="transcript-editor-heading" className="text-lg font-semibold tracking-tight">
        {lesson.title}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {lesson.level ? `${LEVEL_LABELS[lesson.level]} · ` : ""}audio {formatDuration(lesson.durationSec)}
      </p>

      <details className="mt-4 text-sm text-muted-foreground">
        <summary className="cursor-pointer text-foreground">Script format</summary>
        <p className="mt-2">
          One spoken line per line. Optional: <code>[start - end]</code> or <code>[start]</code> in square brackets (m:ss or seconds),{" "}
          <code>Speaker:</code>, and the Portuguese after <code>|</code> or on the next line starting with <code>PT:</code>. Lines without times
          share the time between the nearest timestamps by length; <code>[repeat]</code> or <code>[pause to repeat]</code> adds the
          listener&apos;s turn to say it back, <code>[pause to answer]</code> about 6 seconds. Lines starting with <code>#</code> are ignored,
          except <code># sync: +0.8</code>: if the highlight on the radio comes before the voice, this moves every line of the lesson
          that many seconds later (a minus number moves them earlier). A JSON list of{" "}
          <code>{`{ "start", "end", "speaker", "en", "pt" }`}</code> also works.
        </p>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-background p-3 text-xs text-foreground">{EXAMPLE}</pre>
      </details>

      <label htmlFor="transcript-text" className="mt-5 block text-sm font-medium">
        Script
      </label>
      <textarea
        id="transcript-text"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setResult(null);
        }}
        rows={14}
        spellCheck={false}
        placeholder={EXAMPLE}
        className="mt-2 w-full rounded-xl border border-border bg-background p-3 font-mono text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />

      <div className="mt-3 flex flex-wrap gap-2">
        <input ref={fileRef} type="file" accept=".txt,.json,text/plain,application/json" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
        <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
          <FileUp /> Upload .txt / .json
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!preview?.ok}
          onClick={() => preview?.ok && setText(formatScript(preview.lines))}
          title="Write the estimated times into the text so you can correct them"
        >
          <Clock /> Write times into the script
        </Button>
        <Button type="button" size="sm" disabled={pending || !preview?.ok} onClick={save}>
          <Save /> {pending ? "Saving…" : "Save transcript"}
        </Button>
        {lesson.saved ? (
          <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={remove}>
            <Trash2 /> Remove
          </Button>
        ) : null}
      </div>

      <p aria-live="polite" className={cn("mt-3 min-h-5 text-sm", result?.ok ? "text-cyan" : "text-destructive")}>
        {result?.message ?? (preview && !preview.ok ? preview.error : "")}
      </p>

      {preview?.ok ? (
        <div className="mt-4">
          <p className="text-sm text-muted-foreground">
            Preview: {preview.lines.length} lines
            {preview.estimated ? `, ${preview.estimated} with estimated times` : ", all timed"}
            {preview.syncOffsetSec ? `, moved ${preview.syncOffsetSec > 0 ? "+" : ""}${preview.syncOffsetSec} s by "# sync"` : ""}
            {hasPortuguese(preview.lines) ? ", with Portuguese" : ", English only (listeners won't see the language switch)"}.
          </p>
          <ol className="mt-2 max-h-80 divide-y divide-border overflow-y-auto rounded-xl border border-border text-sm">
            {preview.lines.map((l, i) => (
              <li key={i} className="grid grid-cols-[7.5rem_1fr] gap-3 px-3 py-2">
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {formatTime(l.startSec)}–{formatTime(l.endSec)}
                </span>
                <span>
                  {l.speaker ? <b className="mr-1">{l.speaker}:</b> : null}
                  {l.en}
                  {l.pt ? <span className="block text-muted-foreground" lang="pt-BR">{l.pt}</span> : null}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}
