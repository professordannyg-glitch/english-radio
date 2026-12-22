"use client";

import { useCallback, useRef, type ReactNode } from "react";
import { LiveTranscript } from "@/components/player/live-transcript";
import { heardPosition } from "@/lib/transcript";

/** Plays a lesson that isn't on air yet with the listeners' own transcript component, to check its sync (§19). */
export function SyncPreview({ assetId, title, url, version, children }: { assetId: string; title: string; url: string; version: string | null; children?: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const getLive = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return null;
    const playing = !audio.paused && !audio.seeking && audio.readyState >= 3;
    return { assetId, ...heardPosition({ clockOffsetSec: audio.currentTime, audioOffsetSec: playing ? audio.currentTime : null, playing }) };
  }, [assetId]);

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
      {children}
    </section>
  );
}
