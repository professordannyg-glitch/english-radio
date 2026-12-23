"use client";

import { useCallback, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { approveSync, setLineStart } from "@/app/studio/transcripts/import-actions";
import { LiveTranscript } from "@/components/player/live-transcript";
import { Button } from "@/components/ui/button";
import { formatTime, heardPosition } from "@/lib/transcript";
import { cn } from "@/lib/utils";
import type { DoubtRow } from "@/lib/sync-approval";

export interface PreviewLesson {
  id: string;
  title: string;
  url: string;
  version: string | null;
  /** exact times, but not proven yet: the owner can approve it. */
  waiting: boolean;
  estimated: boolean;
  doubts: DoubtRow[];
}

const STEP = 0.1;
/** How long before a line the jump buttons start playing. */
const LEAD_SEC = 3;

/** Plays a lesson with the listeners' own transcript component, to check, correct and approve its sync (§19, §21). */
export function SyncPreview({ lesson, nextHref }: { lesson: PreviewLesson; nextHref?: string | null }) {
  const { id: assetId, title, url, version, doubts } = lesson;
  const router = useRouter();
  const audioRef = useRef<HTMLAudioElement>(null);
  const moveRef = useRef(0);
  const [move, setMoveState] = useState(0);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const setMove = (sec: number) => {
    const next = Math.max(-10, Math.min(10, Math.round(sec * 10) / 10));
    moveRef.current = next;
    setMoveState(next);
  };
  // Trying an offset: lines lit later = the transcript hears an earlier position. Nothing is saved until Approve.
  const getLive = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return null;
    const playing = !audio.paused && !audio.seeking && audio.readyState >= 3;
    const at = Math.max(0, audio.currentTime - moveRef.current);
    return { assetId, ...heardPosition({ clockOffsetSec: at, audioOffsetSec: playing ? at : null, playing }) };
  }, [assetId]);

  const play = (sec: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, sec - LEAD_SEC);
    void audio.play().catch(() => {});
  };
  const run = (fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>, then?: () => void) =>
    start(async () => {
      try {
        const r = await fn();
        setResult({ ok: r.ok, text: r.ok ? r.message : r.error });
        if (r.ok) then?.();
      } catch {
        setResult({ ok: false, text: "That didn't work. Check your connection and try again." });
      }
    });
  const approve = (next: boolean) =>
    run(
      () => approveSync({ assetId, version: version!, moveSec: moveRef.current }),
      () => {
        setMove(0);
        if (next && nextHref) router.push(nextHref, { scroll: false });
      },
    );

  return (
    <section aria-label="Sync preview" className="mt-6 rounded-xl border border-cyan/40 bg-surface p-4 sm:p-6">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan">Sync preview (only you hear this)</p>
      <h3 className="mt-1 text-lg font-semibold">{title}</h3>
      <audio ref={audioRef} controls preload="metadata" src={url} className="mt-4 w-full" />
      {version ? (
        <LiveTranscript className="mt-4" assetId={assetId} version={version} getLive={getLive} endpoint="/api/studio/transcript" />
      ) : (
        <p className="mt-4 text-sm text-destructive">This lesson has no transcript yet.</p>
      )}

      {version && lesson.waiting ? (
        <>
          {doubts.length ? (
            <div className="mt-5">
              <h4 className="text-sm font-semibold">
                {doubts.length === 1 ? "Listen to this line first" : `Listen to these ${doubts.length} lines first`}
              </h4>
              <p className="mt-1 text-xs text-muted-foreground">
                The timing wasn&apos;t sure here. Press Play; if the line lights at the wrong moment, pick another time.
              </p>
              <ul className="mt-2 max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {doubts.map((d) => (
                  <li key={d.line} className="px-3 py-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => play(d.startSec)} aria-label={`Play line ${d.line + 1}`}>
                        Play {formatTime(d.startSec)}
                      </Button>
                      <span className="min-w-0 flex-1 basis-48">{d.en}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{d.why}</p>
                    {d.options.length ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-muted-foreground">It really starts at:</span>
                        {d.options.map((o) => (
                          <button
                            key={o}
                            type="button"
                            disabled={pending}
                            onClick={() => run(() => setLineStart({ assetId, version, line: d.line, startSec: o }))}
                            className="rounded-full border border-border px-2.5 py-1 font-mono hover:border-cyan/60 disabled:opacity-50"
                          >
                            {formatTime(o)}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <fieldset className="mt-5" disabled={pending}>
            <legend className="text-sm font-semibold">Offset for the whole lesson</legend>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <Button type="button" size="sm" variant="outline" onClick={() => setMove(move - STEP)}>
                Earlier 0.1 s
              </Button>
              <output className="w-16 text-center font-mono" aria-label="Offset">
                {move > 0 ? "+" : ""}
                {move.toFixed(1)} s
              </output>
              <Button type="button" size="sm" variant="outline" onClick={() => setMove(move + STEP)}>
                Later 0.1 s
              </Button>
              {move !== 0 ? (
                <Button type="button" size="sm" variant="outline" onClick={() => setMove(0)}>
                  Reset
                </Button>
              ) : null}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Text lights too early: Later. Too late: Earlier. You see the change at once; Approve sync saves it.</p>
          </fieldset>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button type="button" disabled={pending} onClick={() => approve(false)}>
              Approve sync
            </Button>
            {nextHref ? (
              <Button type="button" variant="outline" disabled={pending} onClick={() => approve(true)}>
                Approve and open the next one
              </Button>
            ) : null}
            <Link href={`/studio/transcripts?id=${assetId}`} className="text-xs text-cyan underline-offset-4 hover:underline">
              Correct the text or the Portuguese
            </Link>
          </div>
        </>
      ) : null}
      {version && lesson.estimated ? <p className="mt-4 text-sm text-destructive">This transcript has estimated times, so its sync can&apos;t be approved. Import its PDF, or write the times in the editor.</p> : null}
      {version && !lesson.waiting && !lesson.estimated ? <p className="mt-4 text-sm text-emerald-300">The sync of this lesson is approved.</p> : null}
      {pending ? <p className="mt-3 text-xs text-muted-foreground">Working…</p> : null}
      {result && !pending ? (
        <p role={result.ok ? "status" : "alert"} className={cn("mt-3 text-sm", result.ok ? "text-emerald-300" : "text-destructive")}>
          {result.text}
        </p>
      ) : null}
    </section>
  );
}
