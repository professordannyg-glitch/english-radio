"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TranscriptChunkResponse } from "@/app/api/transcript/route";
import {
  READING_PAUSE_MS,
  TRANSCRIPT_FADE_PX,
  TRANSCRIPT_MODES,
  TRANSCRIPT_MODE_LABELS,
  TRANSCRIPT_MODE_STORAGE_KEY,
  VoiceOnsets,
  chunkOf,
  liveHighlightIndex,
  initialTranscriptMode,
  lineTexts,
  mergeLines,
  maxBoxHeight,
  retryDelayMs,
  startsSpeakerBlock,
  textPairs,
  textSizeOf,
  transcriptBoxHeight,
  transcriptScrollTop,
  type TranscriptLine,
  type TranscriptMode,
} from "@/lib/transcript";
import { cn } from "@/lib/utils";

const TICK_MS = 100;
/** Time to move to the next line. Timed here, not by the browser, so it always lands, also on a busy phone. */
const GLIDE_MS = 450;
/** Sentences around the current one that a listener can scroll to (complete scripts are sold, §15). */
const READABLE_LINES = 8;
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

const SIZES = {
  large: { main: "text-xl leading-[1.4] sm:text-2xl", second: "text-[1.0625rem] leading-[1.45] sm:text-lg" },
  medium: { main: "text-lg leading-[1.4] sm:text-xl", second: "text-base leading-[1.45] sm:text-[1.0625rem]" },
  small: { main: "text-base leading-[1.4] sm:text-lg", second: "text-[0.9375rem] leading-[1.45] sm:text-base" },
} as const;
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
 * Karaoke transcript: the current line large and highlighted in the middle, the previous and next ones dimmed. The box
 * grows to fit the whole line and its translation on any screen (`transcriptBoxHeight`). A line lights up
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

  const linesRef = useRef(lines);
  const indexRef = useRef(index);
  linesRef.current = lines;
  indexRef.current = index;
  const [boxPx, setBoxPx] = useState(0);
  const boxPxRef = useRef(0);
  const [capPx, setCapPx] = useState(0);
  /** The listener is scrolling by hand: the box waits, then returns to the current line. */
  const [reading, setReading] = useState(false);
  const readUntil = useRef(0);
  const move = useRef<{ from: number; at: number } | null>(null);
  const frame = useRef(0);
  const placed = useRef(false);
  const screen = useRef({ width: 0, height: 0 });

  /** Where the box should be scrolled to now, for the line on air. */
  const targetTop = useCallback((): { top: number } | null => {
    const i = Math.max(0, indexRef.current);
    const [el, line] = [lineRefs.current[i], linesRef.current?.[i]];
    const box = boxRef.current;
    if (!el || !line || !box) return null;
    const live = getLive();
    const progress = live && indexRef.current >= 0 ? (live.offsetSec - line.startSec) / Math.max(1, line.endSec - line.startSec) : 0;
    return { top: transcriptScrollTop({ top: el.offsetTop, height: el.offsetHeight }, box.clientHeight, progress) }; // its size right now, also while it grows
  }, [getLive]);

  /** Puts the box where it belongs at this moment: on the way to a new line, or on the line. */
  const follow = useCallback(() => {
    const box = boxRef.current;
    if (!box || Date.now() < readUntil.current) {
      move.current = null;
      return;
    }
    const to = targetTop();
    if (!to) return;
    const m = move.current;
    const t = m ? Math.min(1, (Date.now() - m.at) / GLIDE_MS) : 1;
    const top = m ? m.from + (to.top - m.from) * (1 - (1 - t) ** 3) : to.top;
    if (t === 1) move.current = null;
    if (Math.abs(box.scrollTop - top) >= 0.5) box.scrollTop = top;
  }, [targetTop]);

  const glide = useCallback(() => {
    const to = targetTop();
    const box = boxRef.current;
    if (!to || !box) return;
    // Only a neighbouring line glides; a far one (joining late, back from another tab) is shown at once.
    const far = Math.abs(box.scrollTop - to.top) > 2 * boxPxRef.current;
    const jump = !placed.current || far || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    placed.current = true;
    move.current = jump ? null : { from: box.scrollTop, at: Date.now() };
    cancelAnimationFrame(frame.current);
    const started = Date.now();
    const step = () => {
      follow();
      const growing = Math.abs((boxRef.current?.clientHeight ?? 0) - boxPxRef.current) > 1 && Date.now() - started < 2 * GLIDE_MS;
      if (move.current || growing) frame.current = requestAnimationFrame(step);
    };
    step();
  }, [targetTop, follow]);

  /** Measures the lines and sizes the box so the current one fits whole. */
  const layout = useCallback(() => {
    const all = linesRef.current;
    if (!all || !boxRef.current) return;
    // A phone's address bar sliding in or out must not resize the box.
    const s = screen.current;
    if (s.width !== window.innerWidth || Math.abs(s.height - window.innerHeight) > 150) screen.current = { width: window.innerWidth, height: window.innerHeight };
    const heights = all.map((_, i) => lineRefs.current[i]?.offsetHeight ?? 0);
    boxPxRef.current = transcriptBoxHeight(heights, indexRef.current, screen.current.height);
    setBoxPx(boxPxRef.current);
    setCapPx(maxBoxHeight(screen.current.height));
    if (Date.now() >= readUntil.current) glide();
  }, [glide]);

  useBeforePaint(layout, [index, lines, mode, withPt, capPx, layout]);

  // Another width or a font that arrives late changes how the text wraps.
  const visible = lines !== null && mode !== null;
  useEffect(() => {
    const box = boxRef.current;
    if (!visible || !box) return;
    placed.current = true;
    let width = box.clientWidth;
    const seen = new ResizeObserver(() => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      layout();
    });
    seen.observe(box);
    window.addEventListener("resize", layout);
    void document.fonts?.ready.then(layout);
    return () => {
      seen.disconnect();
      window.removeEventListener("resize", layout);
      placed.current = false;
      readUntil.current = 0;
      setReading(false);
    };
  }, [visible, key, layout]);

  // Return after reading by hand, and follow a line that is taller than the box while the voice speaks it.
  useEffect(() => {
    if (!visible) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      if (now < readUntil.current) return;
      if (readUntil.current > 0) {
        readUntil.current = 0;
        setReading(false);
        layout();
        return;
      }
      follow(); // a very long line moves with the voice; a movement without screen frames still arrives
    }, TICK_MS);
    return () => {
      window.clearInterval(id);
      cancelAnimationFrame(frame.current);
    };
  }, [visible, layout, follow]);

  const readByHand = () => {
    readUntil.current = Date.now() + READING_PAUSE_MS;
    setReading(true);
  };

  if (!lines || !mode) return null;
  const shown: TranscriptMode = withPt ? mode : "en";

  return (
    <section
      aria-label="Live transcript"
      className={cn("-mx-3 rounded-3xl border border-cyan/15 bg-[#071227]/80 p-1.5 shadow-[inset_0_1px_0_rgb(255_255_255/0.06)] sm:mx-0 sm:p-4", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-2 pt-2 sm:px-1 sm:pt-0">
        <p className="pl-1 text-xs font-semibold uppercase tracking-[0.2em] text-cyan/90">Transcript</p>
        {withPt ? (
          <div role="group" aria-label="Transcript language" className="flex rounded-full border border-white/15 bg-white/[0.04] p-1 text-sm">
            {TRANSCRIPT_MODES.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={shown === m}
                onClick={() => choose(m)}
                className={cn(
                  "min-h-11 min-w-12 whitespace-nowrap rounded-full px-3 font-semibold transition-colors duration-200",
                  shown === m ? "bg-cyan text-[#050B1A]" : "text-foreground/80 hover:text-foreground",
                )}
              >
                {m === "en" ? "EN" : m === "pt" ? "PT" : "EN + PT"}
                <span className="sr-only"> ({TRANSCRIPT_MODE_LABELS[m]})</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div
        ref={boxRef}
        tabIndex={0}
        role="group"
        aria-label="Sentences around the one being spoken"
        aria-live="off"
        onWheel={readByHand}
        onTouchMove={readByHand}
        onKeyDown={(e) => {
          if (/^(Arrow|Page|Home|End)/.test(e.key)) readByHand();
        }}
        onScroll={() => {
          if (Date.now() < readUntil.current) readUntil.current = Date.now() + READING_PAUSE_MS; // still moving after the finger left
        }}
        style={{
          height: boxPx || undefined,
          maskImage: `linear-gradient(to bottom, transparent, #000 ${TRANSCRIPT_FADE_PX}px, #000 calc(100% - ${TRANSCRIPT_FADE_PX}px), transparent)`,
        }}
        className="relative mt-2 min-h-[260px] overflow-y-auto overflow-x-hidden rounded-2xl transition-[height] duration-500 ease-wave [scrollbar-width:none] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none [&::-webkit-scrollbar]:hidden"
      >
        {/* Half a box of space at both ends, so the first and last lines can stand in the middle too. */}
        <ol style={{ paddingBlock: (capPx || 260) / 2 }}>
          {lines.map((line, i) => {
            const { primary, secondary } = lineTexts(line, shown);
            const distance = i - index;
            const named = startsSpeakerBlock(lines, i); // one name per block, only when the speaker changes
            const far = Math.abs(distance);
            const size = SIZES[textSizeOf(primary, secondary)];
            const lang = shown === "pt" && line.pt ? "pt-BR" : "en";
            return (
              <li
                key={line.startSec}
                ref={(el) => {
                  lineRefs.current[i] = el;
                }}
                aria-current={distance === 0 ? "true" : undefined}
                className={cn(
                  "origin-left transition-[opacity,transform] duration-300 ease-wave motion-reduce:transition-none",
                  named || !line.speaker ? "pt-3" : "pt-0", // lines of one teacher stand together
                  distance === 0 ? "opacity-100" : "scale-[0.94]",
                  distance !== 0 && (far > READABLE_LINES ? "opacity-0" : reading ? "opacity-85" : far === 1 ? "opacity-50" : "opacity-20"),
                )}
              >
                <div
                  className={cn(
                    "rounded-2xl border px-3 py-3 transition-colors duration-300 ease-wave sm:px-5 sm:py-4",
                    distance === 0 ? "border-cyan/30 bg-cyan/[0.13]" : "border-transparent",
                  )}
                >
                  {named ? <p data-speaker className="mb-1 text-xs font-semibold uppercase tracking-[0.12em] text-cyan">{line.speaker}</p> : null}
                  {textPairs(primary, secondary).map((pair, p) => (
                    <div key={p} className={p > 0 ? "mt-3" : undefined}>
                      <p lang={lang} className={cn("font-bold text-white [overflow-wrap:anywhere]", size.main)}>
                        {pair.en}
                      </p>
                      {pair.pt ? (
                        <p lang="pt-BR" className={cn("mt-1 text-[#BFE9F5] [overflow-wrap:anywhere]", size.second)}>
                          {pair.pt}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
