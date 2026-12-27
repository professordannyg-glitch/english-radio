"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, Radio, WifiOff } from "lucide-react";
import type { NowResponse } from "@/app/api/now/route";
import { FrequencyLine } from "@/components/player/frequency-line";
import { LiveTranscript } from "@/components/player/live-transcript";
import { ShareButtons } from "@/components/listener/share-buttons";
import { heardPosition, liveAudioPosition, nextLessonWithTranscript } from "@/lib/transcript";
import { TodayList } from "@/components/player/today-list";
import { ScriptRequestButton } from "@/components/listener/script-request";
import { SCRIPT_PRICE_LABEL } from "@/lib/script-requests";
import { Button } from "@/components/ui/button";
import { displayTitle } from "@/lib/display-title";
import { PAUSE_SOUND, volumeAt } from "@/lib/pause-sound";
import { quoteTitle } from "@/lib/quotes";
import { LEVEL_STYLE } from "@/lib/level-style";
import {
  LEVEL_LABELS,
  audioOffsetSec,
  cefrLabel,
  dayClock,
  findSegmentIndex,
  formatDuration,
  levelAt,
  nextLevelStartSec,
  timeCheckAt,
  timeCheckOf,
  weekAtSec,
  type Segment,
} from "@/lib/scheduler";
import type { PlayerSchedule } from "@/lib/station";
import { TIME_VOICE_RATE, pickEnglishVoice, shouldSpeakTime } from "@/lib/time-voice";
import { cn } from "@/lib/utils";

export const STATION_NAME = "Professor Denny English Radio";
/** Re-sync often enough that a saved schedule reaches every listener within seconds (/api/now reads the cache only). */
const SYNC_MS = 15_000;
const TICK_MS = 250;
const MAX_DRIFT_SEC = 1.5;

type Status = "idle" | "loading" | "playing" | "blocked" | "reconnecting" | "offline";

interface Props {
  initial: PlayerSchedule;
  serverNowUTCms: number;
  epochUTCms: number;
}

/** What listeners read. The stored title is a file name and stays as it is everywhere else (CLAUDE.md §23). */
function titleOf(s: Segment | null | undefined): string {
  if (!s) return "";
  if (s.kind === "bed") return "Station break";
  if (s.kind === "quote") return quoteTitle(s.title); // "Change How You Look — Wayne Dyer" (§24)
  return s.kind === "time" ? s.title : displayTitle(s.title);
}

interface View {
  index: number;
  secondsOfDay: number;
  dayIndex: number;
}

/** Speaks the time with the browser's own voice. Never throws: a device without speech still plays the chime and shows the times. */
function speak(sentence: string, volume = 1): void {
  try {
    const synth = window.speechSynthesis;
    const voice = pickEnglishVoice(synth.getVoices());
    if (!voice) return;
    const u = new SpeechSynthesisUtterance(sentence);
    u.lang = "en-US";
    if (voice !== "default") u.voice = voice;
    u.rate = TIME_VOICE_RATE;
    u.volume = volume;
    synth.cancel();
    synth.speak(u);
  } catch {
    // No speech on this device.
  }
}

function hush(): void {
  if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
}

function viewAt(schedule: PlayerSchedule, nowUTCms: number, epochUTCms: number): View {
  const clock = dayClock(nowUTCms, epochUTCms);
  return { ...clock, index: findSegmentIndex(schedule.segments, clock.secondsOfDay) };
}

export function StationPlayer({ initial, serverNowUTCms, epochUTCms }: Props) {
  const [schedule, setSchedule] = useState(initial);
  const [view, setView] = useState<View>(() => viewAt(initial, serverNowUTCms, epochUTCms));
  const [status, setStatus] = useState<Status>("idle");
  const [wantsAudio, setWantsAudio] = useState(false);

  const offsetMs = useRef(0); // server clock minus device clock
  const scheduleRef = useRef(schedule);
  const wantsRef = useRef(false);
  const playingIdRef = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  /** The time announcement already spoken (segment id), and the one being spoken now. */
  const spokenRef = useRef<string | null>(null);
  const voiceUnlocked = useRef(false);
  const progressRef = useRef(0);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const corsOk = useRef(true);
  const cardRef = useRef<HTMLElement>(null);
  const [showMini, setShowMini] = useState(false);

  // Design only: show the sticky mini-player while the main player card is off screen.
  useEffect(() => {
    const card = cardRef.current;
    if (!card || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setShowMini(entry ? !entry.isIntersecting : false), {
      threshold: 0.15,
    });
    observer.observe(card);
    return () => observer.disconnect();
  }, []);
  const retryMs = useRef(2000);

  scheduleRef.current = schedule;
  const now = () => Date.now() + offsetMs.current;

  // Initial offset from the server-rendered time (refined by every sync).
  useEffect(() => {
    offsetMs.current = serverNowUTCms - Date.now();
  }, [serverNowUTCms]);

  /**
   * Position for the transcript: what this listener hears while the audio plays this segment (minus the output
   * latency), else the day clock (paused, loading, reload), so the highlight follows the voice, never runs ahead of it.
   */
  const transcriptLive = useCallback(() => {
    const sch = scheduleRef.current;
    const live = liveAudioPosition(sch.segments, sch.audio, Date.now() + offsetMs.current, epochUTCms);
    if (!live) return null;
    const audio = audioRef.current;
    const playing = !!audio && !audio.paused && !audio.seeking && audio.readyState >= 3 && playingIdRef.current === live.segment.id && !live.segment.loop;
    const ctx = audioCtxRef.current;
    const latencySec = ctx ? (ctx.outputLatency || 0) + (ctx.baseLatency || 0) : 0;
    const pos = heardPosition({ clockOffsetSec: live.offsetSec, audioOffsetSec: playing ? audio.currentTime : null, playing, latencySec });
    return { assetId: live.segment.assetId, ...pos };
  }, [epochUTCms]);

  /** RMS level of what plays now (0–1), from the analyser; null without one (no CORS) or while paused. */
  const levelBuf = useRef<Float32Array<ArrayBuffer> | null>(null);
  const transcriptLevel = useCallback(() => {
    const analyser = analyserRef.current;
    const audio = audioRef.current;
    if (!analyser || !audio || audio.paused) return null;
    if (!levelBuf.current || levelBuf.current.length !== analyser.fftSize) levelBuf.current = new Float32Array(analyser.fftSize);
    const buf = levelBuf.current;
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    return Math.sqrt(sum / buf.length);
  }, []);

  const current: Segment | undefined = schedule.segments[view.index];
  // The short pauses between items (§28) are not worth announcing.
  const next: Segment | null = schedule.segments.slice(view.index + 1).find((s) => s.kind !== "bed") ?? schedule.nextDayFirst;

  /** Points the audio element at the live position of the current segment. */
  const playLive = useCallback(() => {
    const audio = audioRef.current;
    const sch = scheduleRef.current;
    if (!audio || !wantsRef.current) return;
    const v = viewAt(sch, now(), epochUTCms);
    const seg = sch.segments[v.index];
    if (!seg) return;
    const file = sch.audio[seg.assetId];
    if (!file) return;
    playingIdRef.current = seg.id;
    audio.loop = seg.loop;
    audio.volume = volumeAt(seg.assetId, seg.endSec - v.secondsOfDay);
    const seekLive = () => {
      const live = viewAt(scheduleRef.current, now(), epochUTCms);
      audio.currentTime = audioOffsetSec(seg, Math.max(0, live.secondsOfDay - seg.startSec), file.durationSec);
    };
    if (audio.src !== file.url) {
      setStatus((s) => (s === "playing" ? s : "loading"));
      audio.src = file.url;
      audio.addEventListener("loadedmetadata", seekLive, { once: true });
    } else {
      seekLive();
    }
    audio.play().catch((err: unknown) => {
      if (err instanceof DOMException && err.name === "NotAllowedError") setStatus("blocked");
      else if (err instanceof DOMException && err.name === "AbortError") return; // replaced by a newer src
      else setStatus(navigator.onLine ? "reconnecting" : "offline");
    });
  }, [epochUTCms]);

  /** Fetches server time (and a new schedule if the admin changed it or the day rolled over). */
  const sync = useCallback(async () => {
    try {
      const t0 = Date.now();
      const res = await fetch("/api/now", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as NowResponse;
      const rtt = Date.now() - t0;
      offsetMs.current = data.serverNowUTCms + rtt / 2 - Date.now();
      const sch = scheduleRef.current;
      if (data.version && (data.dayIndex !== sch.dayIndex || data.version !== sch.version)) {
        const r = await fetch(`/api/schedule?day=${data.dayIndex}&v=${encodeURIComponent(data.version)}`);
        const fresh = (await r.json()) as PlayerSchedule | null;
        if (fresh) {
          scheduleRef.current = fresh;
          setSchedule(fresh);
          playingIdRef.current = null; // re-point audio at the new day
        }
      }
      setStatus((s) => (s === "offline" ? (wantsRef.current ? "reconnecting" : "idle") : s));
    } catch {
      if (!navigator.onLine) setStatus("offline");
    }
  }, []);

  // Logic tick: follows the clock (also in background tabs, where rAF stops).
  useEffect(() => {
    const id = window.setInterval(() => {
      const sch = scheduleRef.current;
      const v = viewAt(sch, now(), epochUTCms);
      if (v.dayIndex !== sch.dayIndex) {
        void sync();
        return;
      }
      const seg = sch.segments[v.index];
      if (!seg) return;
      progressRef.current = (v.secondsOfDay - seg.startSec) / seg.durationSec;
      setView((prev) => (prev.index === v.index && Math.floor(prev.secondsOfDay) === Math.floor(v.secondsOfDay) ? prev : v));

      const audio = audioRef.current;
      // The time announcement (§20): spoken live after its chime, and never over the next item.
      if (spokenRef.current && spokenRef.current !== seg.id) {
        spokenRef.current = null;
        hush();
      }
      const audible = !!audio && wantsRef.current && !audio.paused && playingIdRef.current === seg.id;
      if (shouldSpeakTime({ kind: seg.kind, offsetSec: v.secondsOfDay - seg.startSec, playing: audible, alreadySpoken: spokenRef.current === seg.id })) {
        spokenRef.current = seg.id;
        speak(timeCheckOf(seg, v.dayIndex, epochUTCms).sentence);
      }
      if (!audio || !wantsRef.current) return;
      if (playingIdRef.current !== seg.id) {
        playLive();
      } else if (!audio.paused && audio.readyState >= 2) {
        const expected = audioOffsetSec(seg, v.secondsOfDay - seg.startSec, sch.audio[seg.assetId]?.durationSec ?? seg.durationSec);
        if (Math.abs(audio.currentTime - expected) > MAX_DRIFT_SEC) audio.currentTime = expected;
      }
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [epochUTCms, playLive, sync]);

  // The soft sound of a pause (§28.6) fades away before the next item. Everything else plays at full volume (playLive).
  const pauseId = current?.assetId === PAUSE_SOUND.id ? current.id : null;
  useEffect(() => {
    if (!pauseId) return;
    const id = window.setInterval(() => {
      const audio = audioRef.current;
      const sch = scheduleRef.current;
      const v = viewAt(sch, now(), epochUTCms);
      const seg = sch.segments[v.index];
      if (audio && seg && playingIdRef.current === seg.id) audio.volume = volumeAt(seg.assetId, seg.endSec - v.secondsOfDay);
    }, 50);
    return () => window.clearInterval(id);
  }, [pauseId, epochUTCms]);

  // Browsers load their voices on first request; leaving the page stops the voice.
  useEffect(() => {
    if ("speechSynthesis" in window) window.speechSynthesis.getVoices();
    return hush;
  }, []);

  // Re-sync every 15 s while visible, and when the tab comes back.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void sync();
    };
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void sync();
    }, SYNC_MS);
    document.addEventListener("visibilitychange", onVisible);
    void sync();
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [sync]);

  // Network state.
  useEffect(() => {
    const offline = () => setStatus("offline");
    const online = () => {
      setStatus(wantsRef.current ? "reconnecting" : "idle");
      void sync().then(() => {
        playingIdRef.current = null;
        playLive();
      });
    };
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    };
  }, [playLive, sync]);

  // Try to start on load; browsers usually block this, which shows the "Tap to listen" overlay.
  useEffect(() => {
    wantsRef.current = true;
    setWantsAudio(true);
    playLive();
  }, [playLive]);

  // Audio element events.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    // Short buffering between segments is normal; only a stall over 2 s shows "Reconnecting".
    let waitTimer = 0;
    const onPlaying = () => {
      window.clearTimeout(waitTimer);
      setStatus("playing");
      retryMs.current = 2000;
    };
    const onWaiting = () => {
      window.clearTimeout(waitTimer);
      waitTimer = window.setTimeout(() => {
        if (wantsRef.current && audio.readyState < 3) setStatus("reconnecting");
      }, 2000);
    };
    const onEnded = () => {
      playingIdRef.current = null;
      playLive();
    };
    const onError = () => {
      if (!wantsRef.current) return;
      if (corsOk.current && audio.crossOrigin && !analyserRef.current) {
        // Storage without CORS headers: play without the analyser (the line stays flat but progresses).
        corsOk.current = false;
        audio.removeAttribute("crossorigin");
        playingIdRef.current = null;
        audio.removeAttribute("src");
        playLive();
        return;
      }
      setStatus(navigator.onLine ? "reconnecting" : "offline");
      const wait = retryMs.current;
      retryMs.current = Math.min(30_000, wait * 2);
      window.setTimeout(() => {
        playingIdRef.current = null;
        audio.removeAttribute("src");
        playLive();
      }, wait);
    };
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("waiting", onWaiting);
    audio.addEventListener("stalled", onWaiting);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);
    return () => {
      window.clearTimeout(waitTimer);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("waiting", onWaiting);
      audio.removeEventListener("stalled", onWaiting);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
    };
  }, [playLive]);

  const ensureAnalyser = () => {
    const audio = audioRef.current;
    if (!audio || analyserRef.current || !corsOk.current) {
      void audioCtxRef.current?.resume();
      return;
    }
    try {
      const ctx = new AudioContext();
      const source = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
    } catch {
      corsOk.current = false;
    }
  };

  const listen = useCallback(() => {
    ensureAnalyser();
    if (!voiceUnlocked.current) {
      // iPhones allow speech only after one utterance inside a tap: a silent one.
      voiceUnlocked.current = true;
      speak(" ", 0);
    }
    wantsRef.current = true;
    setWantsAudio(true);
    playingIdRef.current = null; // always rejoin live
    playLive();
  }, [playLive]);

  const stop = useCallback(() => {
    wantsRef.current = false;
    setWantsAudio(false);
    audioRef.current?.pause();
    hush();
    setStatus("idle");
  }, []);

  // Media Session: lock screen and headset controls.
  const level = levelAt(view.secondsOfDay);
  useEffect(() => {
    if (!("mediaSession" in navigator) || !current) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: current.kind === "bed" ? STATION_NAME : titleOf(current),
      artist: STATION_NAME,
      album: `${LEVEL_LABELS[level]} hour`,
    });
    navigator.mediaSession.setActionHandler("play", listen);
    navigator.mediaSession.setActionHandler("pause", stop);
    navigator.mediaSession.setActionHandler("stop", stop);
  }, [current, level, listen, stop]);
  useEffect(() => {
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = status === "playing" ? "playing" : "paused";
  }, [status]);

  const elapsed = current ? view.secondsOfDay - current.startSec : 0;
  const percent = current ? Math.round((elapsed / current.durationSec) * 100) : 0;
  const nextLevel = levelAt(nextLevelStartSec(view.secondsOfDay) % 86_400);
  const nextLevelUTCms = useMemo(
    () => epochUTCms + view.dayIndex * 86_400_000 + nextLevelStartSec(view.secondsOfDay) * 1000,
    [epochUTCms, view.dayIndex, view.secondsOfDay],
  );
  const playing = status === "playing" || status === "loading" || status === "reconnecting";
  const clock = timeCheckAt(epochUTCms + view.dayIndex * 86_400_000 + Math.floor(view.secondsOfDay) * 1000);
  const nextLyrics = nextLessonWithTranscript(schedule.segments, view.index, schedule.transcripts);
  const announcement = current?.kind === "time" ? timeCheckOf(current, view.dayIndex, epochUTCms) : null;

  return (
    <>
      <audio ref={audioRef} preload="none" crossOrigin="anonymous" />

      <section ref={cardRef} aria-label="Live player" className="glass mt-10 rounded-3xl p-5 animate-rise-in sm:mt-12 sm:p-7">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-[0.2em] transition-colors duration-300",
              status === "playing" ? "border-amber/60 bg-amber/10 text-amber" : "border-white/10 text-muted-foreground",
            )}
          >
            <span aria-hidden className={cn("size-1.5 rounded-full bg-amber", status === "playing" && "animate-pulse")} />
            Live
          </span>
          <span className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold", LEVEL_STYLE[level].chip)}>
            {LEVEL_LABELS[level]} hour
            <span className="font-mono opacity-80">{cefrLabel(level)}</span>
          </span>
          {schedule.special ? (
            <span className="inline-flex items-center rounded-full border border-amber/60 bg-amber/10 px-3 py-1 text-xs font-semibold text-amber">
              <span aria-hidden className="mr-1.5">🎄</span>
              {schedule.special.label}
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full border border-white/10 px-3 py-1 text-xs font-semibold text-foreground/85">
              Week {weekAtSec(schedule.weeks, view.secondsOfDay)} of 4
            </span>
          )}
        </div>
        {schedule.special ? <p className="mt-4 text-sm font-medium leading-relaxed text-foreground/90">{schedule.special.greeting}</p> : null}

        <p className="mt-7 text-xs font-semibold uppercase tracking-[0.2em] text-cyan/80">Now playing</p>
        <h2 className="mt-2 min-h-[2lh] break-words text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">{titleOf(current)}</h2>

        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums text-foreground/85" aria-label="Station time">
          <span className="whitespace-nowrap">
            <span className="font-semibold">{(announcement ?? clock).brasilia}</span> <span className="text-muted-foreground">Brasília Time</span>
          </span>
          <span className="whitespace-nowrap">
            <span className="font-semibold">{(announcement ?? clock).eastern}</span> <span className="text-muted-foreground">Eastern</span>
          </span>
        </p>
        {announcement ? <p className="mt-4 text-lg leading-relaxed">{announcement.sentence}</p> : null}

        {current && !schedule.transcripts?.[current.assetId] && nextLyrics ? (
          <p className="mt-4 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-muted-foreground">
            Lessons have scrolling text and Portuguese. They come back with the next lesson, at{" "}
            <span className="whitespace-nowrap font-semibold text-foreground">{timeCheckOf(nextLyrics, view.dayIndex, epochUTCms).brasilia} Brasília Time</span>.
          </p>
        ) : null}

        <LiveTranscript
          className="mt-4"
          assetId={current?.assetId ?? null}
          version={(current && schedule.transcripts?.[current.assetId]) ?? null}
          getLive={transcriptLive}
          getLevel={transcriptLevel}
        />

        <FrequencyLine
          className="mt-5"
          progressRef={progressRef}
          analyserRef={analyserRef}
          active={status === "playing"}
          percent={percent}
        />
        <div className="mt-1 flex justify-between font-mono text-xs tabular-nums text-muted-foreground">
          <span>{formatDuration(elapsed)}</span>
          <span>−{formatDuration(current ? current.durationSec - elapsed : 0)}</span>
        </div>

        <div className="mt-7 flex items-center gap-4">
          <Button
            size="lg"
            className="size-[4.5rem] shrink-0 rounded-full bg-amber p-0 text-[#1a1204] shadow-[0_0_0_1px_rgb(245_165_36/0.5),0_12px_36px_-8px_rgb(245_165_36/0.7)] hover:bg-amber/90 [&_svg]:size-7"
            aria-label={playing ? "Pause" : "Listen live"}
            onClick={playing ? stop : listen}
          >
            {playing ? <Pause /> : <Play className="translate-x-0.5" />}
          </Button>
          <div className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Next up</p>
            <p className="mt-0.5 break-words text-sm font-medium leading-snug">{titleOf(next) || "—"}</p>
          </div>
        </div>

        <ScriptRequestButton
          className="mt-5 w-full sm:w-auto"
          lessonId={current?.kind === "lesson" ? current.assetId : undefined}
          label={current?.kind === "lesson" ? `Get this lesson's script — ${SCRIPT_PRICE_LABEL}` : `Request a Script — ${SCRIPT_PRICE_LABEL}`}
        />

        <ShareButtons
          className="mt-5"
          lessonTitle={current?.kind === "lesson" ? titleOf(current) : null}
          level={current?.kind === "lesson" ? (current.level ?? level) : null}
        />

        {status === "offline" || status === "reconnecting" ? (
          <p role="status" className="mt-5 inline-flex items-center gap-2 text-sm text-muted-foreground">
            {status === "offline" ? <WifiOff aria-hidden className="size-4" /> : <Radio aria-hidden className="size-4 animate-pulse" />}
            {status === "offline" ? "You're offline. The station will rejoin live when you're back." : "Reconnecting to the live signal…"}
          </p>
        ) : null}
      </section>

      <TodayList
        className="mt-14"
        epochUTCms={epochUTCms}
        dayIndex={view.dayIndex}
        secondsOfDay={view.secondsOfDay}
        nextLevel={LEVEL_LABELS[nextLevel]}
        nextLevelUTCms={nextLevelUTCms}
      />

      {/* Sticky mini-player: appears when the main player scrolls out of view. */}
      <div
        aria-hidden={!showMini}
        className={cn(
          "fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] transition-[transform,opacity] duration-300 ease-wave",
          showMini ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-full opacity-0",
        )}
      >
        <div className="glass mx-auto flex max-w-2xl items-center gap-3 rounded-2xl p-2.5 pr-4">
          <Button
            size="icon"
            tabIndex={showMini ? 0 : -1}
            className="size-12 shrink-0 rounded-full bg-amber text-[#1a1204] hover:bg-amber/90 [&_svg]:size-5"
            aria-label={playing ? "Pause" : "Listen live"}
            onClick={playing ? stop : listen}
          >
            {playing ? <Pause /> : <Play className="translate-x-0.5" />}
          </Button>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              <span aria-hidden className={cn("size-1.5 rounded-full", LEVEL_STYLE[level].dot)} />
              {LEVEL_LABELS[level]} · {cefrLabel(level)}
            </p>
            <p className="break-words text-sm font-medium leading-snug">{titleOf(current)}</p>
          </div>
          <span className="h-1 w-8 shrink-0 overflow-hidden rounded-full bg-white/10 sm:w-16" aria-hidden>
            <span className="block h-full rounded-full bg-cyan transition-[width] duration-300" style={{ width: `${percent}%` }} />
          </span>
        </div>
      </div>

      {status === "blocked" && wantsAudio ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-background/80 p-6 backdrop-blur-sm">
          <div className="glass flex flex-col items-center rounded-3xl px-8 py-10 text-center">
            <p className="font-display text-xl font-bold">{STATION_NAME}</p>
            <p className="mt-2 text-sm text-muted-foreground">Your browser needs one tap before sound can play.</p>
            <Button size="lg" className="mt-8 bg-amber text-[#1a1204] hover:bg-amber/90" onClick={listen} autoFocus>
              <Play /> Tap to listen live
            </Button>
            <button type="button" onClick={stop} className="mt-4 text-sm text-muted-foreground underline-offset-4 hover:underline">
              Not now
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
