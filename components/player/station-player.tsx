"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, Radio, WifiOff } from "lucide-react";
import type { NowResponse } from "@/app/api/now/route";
import { FrequencyLine } from "@/components/player/frequency-line";
import { TodayList } from "@/components/player/today-list";
import { Button } from "@/components/ui/button";
import {
  LEVEL_LABELS,
  audioOffsetSec,
  dayClock,
  findSegmentIndex,
  formatDuration,
  levelAt,
  nextLevelStartSec,
  type Segment,
} from "@/lib/scheduler";
import type { PlayerSchedule } from "@/lib/station";
import { cn } from "@/lib/utils";

export const STATION_NAME = "Professor Denny English Radio";
const SYNC_MS = 60_000;
const TICK_MS = 250;
const MAX_DRIFT_SEC = 1.5;

type Status = "idle" | "loading" | "playing" | "blocked" | "reconnecting" | "offline";

interface Props {
  initial: PlayerSchedule;
  serverNowUTCms: number;
  epochUTCms: number;
}

interface View {
  index: number;
  secondsOfDay: number;
  dayIndex: number;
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
  const progressRef = useRef(0);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const corsOk = useRef(true);
  const retryMs = useRef(2000);

  scheduleRef.current = schedule;
  const now = () => Date.now() + offsetMs.current;

  // Initial offset from the server-rendered time (refined by every sync).
  useEffect(() => {
    offsetMs.current = serverNowUTCms - Date.now();
  }, [serverNowUTCms]);

  const current: Segment | undefined = schedule.segments[view.index];
  const next: Segment | null = schedule.segments[view.index + 1] ?? schedule.nextDayFirst;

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

  // Re-sync every minute while visible, and when the tab comes back.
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
    wantsRef.current = true;
    setWantsAudio(true);
    playingIdRef.current = null; // always rejoin live
    playLive();
  }, [playLive]);

  const stop = useCallback(() => {
    wantsRef.current = false;
    setWantsAudio(false);
    audioRef.current?.pause();
    setStatus("idle");
  }, []);

  // Media Session: lock screen and headset controls.
  const level = levelAt(view.secondsOfDay);
  useEffect(() => {
    if (!("mediaSession" in navigator) || !current) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: current.kind === "bed" ? STATION_NAME : current.title,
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
  const titleOf = (s: Segment | null | undefined) => (!s ? "" : s.kind === "bed" ? "Station break" : s.title);

  return (
    <>
      <audio ref={audioRef} preload="none" crossOrigin="anonymous" />

      <section aria-label="Live player" className="mt-12 sm:mt-16">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-widest",
              status === "playing" ? "border-amber/60 text-amber" : "border-border text-muted-foreground",
            )}
          >
            <span aria-hidden className={cn("size-1.5 rounded-full bg-amber", status === "playing" && "animate-pulse")} />
            Live
          </span>
          <span className="rounded-full bg-signal/15 px-3 py-1 text-xs font-medium text-signal">{LEVEL_LABELS[level]} hour</span>
        </div>

        <p className="mt-8 text-xs uppercase tracking-widest text-muted-foreground">Now playing</p>
        <h2 className="mt-2 min-h-[2lh] text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">{titleOf(current)}</h2>

        <FrequencyLine
          className="mt-6"
          progressRef={progressRef}
          analyserRef={analyserRef}
          active={status === "playing"}
          percent={percent}
        />
        <div className="mt-1 flex justify-between font-mono text-xs tabular-nums text-muted-foreground">
          <span>{formatDuration(elapsed)}</span>
          <span>−{formatDuration(current ? current.durationSec - elapsed : 0)}</span>
        </div>

        <div className="mt-8 flex items-center gap-4">
          <Button
            size="lg"
            className="size-16 rounded-full p-0 [&_svg]:size-6"
            aria-label={playing ? "Pause" : "Listen live"}
            onClick={playing ? stop : listen}
          >
            {playing ? <Pause /> : <Play className="translate-x-0.5" />}
          </Button>
          <div className="min-w-0 text-sm">
            <p className="text-muted-foreground">Next</p>
            <p className="truncate">{titleOf(next) || "—"}</p>
          </div>
        </div>

        {status === "offline" || status === "reconnecting" ? (
          <p role="status" className="mt-6 inline-flex items-center gap-2 text-sm text-muted-foreground">
            {status === "offline" ? <WifiOff aria-hidden className="size-4" /> : <Radio aria-hidden className="size-4 animate-pulse" />}
            {status === "offline" ? "You're offline. The station will rejoin live when you're back." : "Reconnecting to the live signal…"}
          </p>
        ) : null}
      </section>

      <TodayList
        className="mt-16"
        epochUTCms={epochUTCms}
        dayIndex={view.dayIndex}
        secondsOfDay={view.secondsOfDay}
        nextLevel={LEVEL_LABELS[nextLevel]}
        nextLevelUTCms={nextLevelUTCms}
      />

      {status === "blocked" && wantsAudio ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-background/80 p-6 backdrop-blur-sm">
          <div className="flex flex-col items-center text-center">
            <p className="font-display text-xl font-bold">{STATION_NAME}</p>
            <p className="mt-2 text-sm text-muted-foreground">Your browser needs one tap before sound can play.</p>
            <Button size="lg" className="mt-8" onClick={listen} autoFocus>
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
