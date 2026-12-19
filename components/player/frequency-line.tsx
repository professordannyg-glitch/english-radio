"use client";

import { useEffect, useRef, type RefObject } from "react";
import { cn } from "@/lib/utils";

interface FrequencyLineProps {
  /** 0–1 progress through the current segment, written by the player without re-rendering. */
  progressRef: RefObject<number>;
  /** Live audio analyser, when the browser allows one. */
  analyserRef: RefObject<AnalyserNode | null>;
  /** True while audio is playing: the line moves with the sound. */
  active: boolean;
  /** Rounded percentage for assistive tech (updated about once a second). */
  percent: number;
  className?: string;
}

const AIRED = "#22D3EE";
const REST = "#1E3358";

/**
 * The station's signature element: a horizontal line that reacts to the audio
 * and doubles as segment progress (cyan = already aired).
 */
export function FrequencyLine({ progressRef, analyserRef, active, percent, className }: FrequencyLineProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let samples: Uint8Array<ArrayBuffer> | null = null;
    let raf = 0;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(canvas.clientWidth * dpr);
      canvas.height = Math.round(canvas.clientHeight * dpr);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const draw = () => {
      const { width: w, height: h } = canvas;
      const mid = h / 2;
      const analyser = analyserRef.current;
      const moving = active && analyser && !reduced.matches;
      if (moving) {
        if (!samples || samples.length !== analyser.fftSize) samples = new Uint8Array(analyser.fftSize);
        analyser.getByteTimeDomainData(samples);
      }
      const yAt = (x: number) => {
        if (!moving || !samples) return mid;
        const v = (samples[Math.floor((x / w) * (samples.length - 1))]! - 128) / 128;
        return mid + v * h * 0.42;
      };
      const split = Math.max(0, Math.min(1, progressRef.current ?? 0)) * w;

      ctx.clearRect(0, 0, w, h);
      ctx.lineWidth = Math.max(1.5, (window.devicePixelRatio || 1) * 1.5);
      ctx.lineJoin = "round";
      for (const [from, to, color] of [
        [0, split, AIRED],
        [split, w, REST],
      ] as const) {
        if (to - from < 1) continue;
        ctx.beginPath();
        ctx.strokeStyle = color;
        for (let x = from; x <= to; x += 2) ctx.lineTo(x, yAt(x));
        ctx.stroke();
      }
      // Playhead dot
      ctx.beginPath();
      ctx.fillStyle = AIRED;
      ctx.shadowColor = AIRED;
      ctx.shadowBlur = 12 * (window.devicePixelRatio || 1);
      ctx.arc(split, yAt(split), Math.max(3, h * 0.07), 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [active, analyserRef, progressRef]);

  return (
    <div
      role="progressbar"
      aria-label="Progress of the current segment"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn("relative h-14 w-full", className)}
    >
      <canvas ref={canvasRef} aria-hidden className="absolute inset-0 size-full" />
    </div>
  );
}
