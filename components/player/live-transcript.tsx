"use client";

import { useEffect, useRef, useState } from "react";
import type { TranscriptChunkResponse } from "@/app/api/transcript/route";
import {
  TRANSCRIPT_MODES,
  TRANSCRIPT_MODE_LABELS,
  TRANSCRIPT_MODE_STORAGE_KEY,
  VoiceOnsets,
  chunkOf,
  liveHighlightIndex,
  initialTranscriptMode,
  lineTexts,
  mergeLines,
  retryDelayMs,
  type TranscriptLine,
  type TranscriptMode,
} from "@/lib/transcript";
import { cn } from "@/lib/utils";

const TICK_MS = 100;
/** Voice-onset sampling: fine enough to catch the 0.3 s silences between spoken lines. */
const LEVEL_MS = 40;

/**
 * Lines loaded so far by "id:version" (merged chunks) and which chunks were asked for. The server sends only the lines
 * around the live moment (complete scripts are sold, §15), so the player fetches one chunk per minute of audio.
 */
const loaded = new Map<
  string,
  { lines: TranscriptLine[]; hasPortuguese: boolean; exact: boolean | null; chunks: Set<number>; failed: number; retryAt: number }
>();

function entryFor(key: string) {
  let entry = loaded.get(key);
  if (!entry) {
    entry = { lines: [], hasPortuguese: false, exact: null, chunks: new Set(), failed: 0, retryAt: 0 };
    loaded.set(key, entry);
  }
  return entry;
}

interface Props {
  /** The asset on air and its transcript version (from the day schedule); no version = no transcript. */
  assetId: string | null;
  version: string | null;
  /**
   * Position in the current audio file: what the listener hears while the audio plays (heard = true), else the
   * station day clock (paused, loading), so everyone still sees the same line at the same second.
   */
  getLive: () => { assetId: string; offsetSec: number; heard: boolean } | null;
  /** Audio level (RMS 0–1) from the analyser, or null when there is none; used to light a line when its voice starts. */
  getLevel?: () => number | null;
  className?: string;
  /** Where the lines come from. The Studio's sync preview uses its own admin-only address (§19). */
  endpoint?: string;
}

/**
 * Scrolling transcript preview: previous line faded, current line highlighted, next line visible. A line lights up
 * when its voice starts: at its measured start for exact transcripts, else from voice onsets around the estimated
 * start; never before. Positions are what the listener hears (audio position minus output latency); paused, it
 * follows the day clock. Renders nothing when the lesson has no transcript,
 * and nothing it does (fetch errors included) can touch playback.
 */
export function LiveTranscript({ assetId, version, getLive, getLevel, className, endpoint = "/api/transcript" }: Props) {
  const key = assetId && version ? `${assetId}:${version}` : null;
  const [lines, setLines] = useState<TranscriptLine[] | null>(() => (key && loaded.get(key)?.lines.length ? loaded.get(key)!.lines : null));
  const [withPt, setWithPt] = useState(() => (key ? (loaded.get(key)?.hasPortuguese ?? false) : false));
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

  // Follow the clock; fetch the chunk around the live moment when it is not loaded yet (CDN-shared between listeners).
  useEffect(() => {
    if (!key || !assetId || !version) {
      setLines(null);
      return;
    }
    const entry = entryFor(key);
    setLines(entry.lines.length ? entry.lines : null);
    setWithPt(entry.hasPortuguese);
    const ctrl = new AbortController();
    const inFlight = new Set<number>();

    // A failed load is tried again after a pause, for as long as the lesson plays; it never gives up on a lesson.
    const failed = () => {
      entry.failed++;
      entry.retryAt = Date.now() + retryDelayMs(entry.failed);
    };

    const request = (chunk: number) => {
      if (entry.chunks.has(chunk) || inFlight.has(chunk) || Date.now() < entry.retryAt) return;
      inFlight.add(chunk);
      const q = `id=${encodeURIComponent(assetId)}&v=${encodeURIComponent(version)}&chunk=${chunk}`;
      fetch(`${endpoint}?${q}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? (r.json() as Promise<TranscriptChunkResponse | null>) : null))
        .then((t) => {
          inFlight.delete(chunk);
          if (!t || !Array.isArray(t.lines)) {
            failed(); // e.g. the clocks disagreed at a hand-off
            return;
          }
          entry.failed = 0;
          entry.chunks.add(chunk);
          entry.lines = mergeLines(entry.lines, t.lines);
          entry.hasPortuguese = entry.hasPortuguese || t.hasPortuguese;
          entry.exact = (entry.exact ?? true) && t.exact === true;
          setLines(entry.lines.length ? entry.lines : null);
          setWithPt(entry.hasPortuguese);
        })
        .catch(() => {
          inFlight.delete(chunk);
          if (!ctrl.signal.aborted) failed(); // a failing fetch just leaves the transcript hidden; it never touches playback
        });
    };

    // Voice onsets of this lesson as heard here (positions in the file, so they survive pause, seek and re-sync).
    const voice = new VoiceOnsets();
    let lastOffset = -Infinity;
    let lastIndex = -1;
    let levelSeen = false; // the analyser gives real levels (not all zeros)

    const update = () => {
      const live = getLive();
      if (!live || live.assetId !== assetId) {
        lastIndex = -1;
        setIndex(-1);
        return;
      }
      request(chunkOf(live.offsetSec));
      const listening = live.heard && levelSeen && voice.usable(live.offsetSec);
      let next = liveHighlightIndex(entry.lines, live.offsetSec, { exact: entry.exact === true, voice: listening ? voice : null });
      // Never step back while time moves forward (e.g. voice tracking switching on); a real jump back re-syncs.
      if (next < lastIndex && live.offsetSec >= lastOffset - 0.5) next = lastIndex;
      lastOffset = live.offsetSec;
      lastIndex = next;
      setIndex(next);
    };
    const sample = () => {
      const live = getLive();
      const level = getLevel?.() ?? null;
      if (!live || live.assetId !== assetId || !live.heard || level === null) return;
      if (level > 0) levelSeen = true;
      voice.feed(live.offsetSec, level);
    };
    update();
    const id = window.setInterval(update, TICK_MS);
    const levelId = getLevel ? window.setInterval(sample, LEVEL_MS) : 0;
    return () => {
      window.clearInterval(id);
      if (levelId) window.clearInterval(levelId);
      ctrl.abort();
    };
  }, [key, assetId, version, getLive, getLevel, endpoint]);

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
  const shown: TranscriptMode = withPt ? mode : "en";

  return (
    <section aria-label="Live transcript" className={cn("rounded-2xl border border-white/10 bg-white/[0.03] p-3 sm:p-4", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Transcript</p>
        {withPt ? (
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
