import { Mic } from "lucide-react";
import { cn } from "@/lib/utils";

const BARS = [0.35, 0.6, 0.85, 0.5, 1, 0.7, 0.45, 0.9, 0.55, 0.75, 0.4, 0.65];

/** Decorative motif: a glowing globe with a microphone, and animated waveform bars. */
export function HeroVisual({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("relative grid place-items-center", className)}>
      <div className="absolute inset-0 rounded-full bg-cyan/20 blur-3xl animate-ring-glow" />
      <svg viewBox="0 0 120 120" className="relative size-full text-cyan">
        <defs>
          <radialGradient id="globe-fill" cx="40%" cy="35%" r="70%">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#0a1a3a" stopOpacity="0.1" />
          </radialGradient>
        </defs>
        <circle cx="60" cy="60" r="50" fill="url(#globe-fill)" stroke="currentColor" strokeOpacity="0.7" strokeWidth="1.2" />
        <ellipse cx="60" cy="60" rx="22" ry="50" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1" />
        <ellipse cx="60" cy="60" rx="40" ry="50" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="1" />
        <path d="M10 60h100M18 35h84M18 85h84" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1" />
      </svg>
      <span className="absolute grid size-[38%] place-items-center rounded-full bg-background/70 text-amber ring-1 ring-amber/40 shadow-[0_0_30px_-4px_rgb(245_165_36/0.6)]">
        <Mic className="size-1/2" strokeWidth={1.75} />
      </span>
      <div className="absolute -bottom-3 left-1/2 flex h-8 -translate-x-1/2 items-end gap-[3px]">
        {BARS.map((h, i) => (
          <span
            key={i}
            className="w-[3px] rounded-full bg-cyan/80 animate-wave-bar"
            style={{ height: `${h * 100}%`, animationDelay: `${i * 90}ms` }}
          />
        ))}
      </div>
    </div>
  );
}
