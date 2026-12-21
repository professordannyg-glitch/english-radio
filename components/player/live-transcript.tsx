"use client";

import { useEffect, useRef, useState } from "react";
import type { PublicTranscript } from "@/lib/transcripts";
import {
  TRANSCRIPT_MODES,
  TRANSCRIPT_MODE_LABELS,
  TRANSCRIPT_MODE_STORAGE_KEY,
  effectiveMode,
  hasPortuguese,
  initialTranscriptMode,
  lineIndexAt,
  lineTexts,
  type TranscriptLine,
  type TranscriptMode,
} from "@/lib/transcript";
import { cn } from "@/lib/utils";

const TICK_MS = 200;

/** Loaded transcripts by "id:version", shared across segments so a lesson's lines are fetched once per page. */
const loaded = new Map<string, TranscriptLine[] | null>();

interface Props {
  /** The asset on air and its transcript version (from the day schedule); no version = no transcript. */
  assetId: string | null;
  version: string | null;
  /** Live position in the current audio file, from the station day clock (never from the audio element). */
  getLive: () => { assetId: string; offsetSec: number } | null;
  className?: string;
}

/**
 * Scrolling transcript preview: previous line faded, current line highlighted, next line visible. Follows the day
 * clock, so every listener sees the same line at the same second. Renders nothing when the lesson has no transcript,
 * and nothing it does (fetch errors included) can touch playback.
 */
export function LiveTranscript({ assetId, version, getLive, className }: Props) {
  const key = assetId && version ? `${assetId}:${version}` : null;
  const [lines, setLines] = useState<TranscriptLine[] | null>(() => (key ? (loaded.get(key) ?? null) : null));
  const [mode, setMode] = useState<TranscriptMode | null>(null);
  const [index, setIndex] = useState(-1);
  const boxRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<(HTMLLIElement | null)[]>([]);

  // Language: a saved choice, else the device language (Portuguese devices: English + Portuguese).
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(TRANSCRIPT_MODE_STORAGE_KEY);
    } catch {
      // Storage blocked (private mode): fall back to the device language.
    }
    setMode(initialTranscriptMode(saved, navigator.language));
  }, []);

  const choose = (m: TranscriptMode) => {
    setMode(m);
    try {
      window.localStorage.setItem(TRANSCRIPT_MODE_STORAGE_KEY, m);
    } catch {
      // Not saved; the choice still applies until the page closes.
    }
  };

  // Fetch the lines for the lesson on air (CDN-cached by version).
  useEffect(() => {
    if (!key || !assetId || !version) {
      setLines(null);
      return;
    }
    if (loaded.has(key)) {
      setLines(loaded.get(key) ?? null);
      return;
    }
    setLines(null);
    const ctrl = new AbortController();
    fetch(`/api/transcript?id=${encodeURIComponent(assetId)}&v=${encodeURIComponent(version)}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<PublicTranscript | null>) : null))
      .then((t) => {
        const valid = t && Array.isArray(t.lines) && t.lines.length > 0 ? t.lines : null;
        loaded.set(key, valid);
        setLines(valid);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setLines(null); // a failed fetch just hides the transcript (retried on the next lesson)
      });
    return () => ctrl.abort();
  }, [key, assetId, version]);

  // Follow the clock.
  useEffect(() => {
    if (!lines || !assetId) return;
    const update = () => {
      const live = getLive();
      setIndex(live && live.assetId === assetId ? lineIndexAt(lines, live.offsetSec) : -1);
    };
    update();
    const id = window.setInterval(update, TICK_MS);
    return () => window.clearInterval(id);
  }, [lines, assetId, getLive]);

  // Keep the current line centred inside the box (scrolls the box only, never the page).
  useEffect(() => {
    const box = boxRef.current;
    const el = lineRefs.current[Math.max(0, index)];
    if (!box || !el) return;
    const top = el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    box.scrollTo({ top: Math.max(0, top), behavior: reduce ? "auto" : "smooth" });
  }, [index, lines, mode]);

  if (!lines || !mode) return null;
  const shown = effectiveMode(mode, lines);

  return (
    <section aria-label="Live transcript" className={cn("rounded-2xl border border-white/10 bg-white/[0.03] p-3 sm:p-4", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Transcript</p>
        {hasPortuguese(lines) ? (
          <div role="group" aria-label="Transcript language" className="flex rounded-full border border-white/10 p-0.5 text-xs">
            {TRANSCRIPT_MODES.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={shown === m}
                onClick={() => choose(m)}
                className={cn(
                  "rounded-full px-2.5 py-1 font-medium transition-colors duration-200",
                  shown === m ? "bg-cyan/15 text-cyan" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {m === "en" ? "EN" : m === "pt" ? "PT" : "EN + PT"}
                <span className="sr-only"> ({TRANSCRIPT_MODE_LABELS[m]})</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div ref={boxRef} className={cn("relative mt-2 overflow-hidden", shown === "en-pt" ? "h-[12.5rem]" : "h-[8.5rem]")} aria-live="off">
        <ol className="space-y-2 py-10">
          {lines.map((line, i) => {
            const { primary, secondary } = lineTexts(line, shown);
            const distance = i - index;
            return (
              <li
                key={i}
                ref={(el) => {
                  lineRefs.current[i] = el;
                }}
                aria-current={distance === 0 ? "true" : undefined}
                className={cn(
                  "rounded-lg px-2 py-1 leading-snug transition-[opacity,color,background-color] duration-300 ease-wave",
                  distance === 0 && "bg-cyan/10 text-foreground",
                  distance === -1 && "text-muted-foreground opacity-50",
                  distance === 1 && "text-foreground/80 opacity-90",
                  Math.abs(distance) > 1 && "opacity-0",
                )}
              >
                <p lang={shown === "pt" && line.pt ? "pt-BR" : "en"} className={cn("text-sm sm:text-base", distance === 0 && "font-medium")}>
                  {line.speaker ? <span className="mr-1.5 font-semibold text-cyan/90">{line.speaker}:</span> : null}
                  {primary}
                </p>
                {secondary ? (
                  <p lang="pt-BR" className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
                    {secondary}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
