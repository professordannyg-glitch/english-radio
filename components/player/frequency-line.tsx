import { cn } from "@/lib/utils";

interface FrequencyLineProps {
  /** Segment progress from 0 to 1. The amber part of the line is what has aired. */
  progress: number;
  className?: string;
}

/**
 * The WAVE signature element: a horizontal frequency line that doubles as segment progress.
 * This is the static form. P6 drives its shape from a Web Audio AnalyserNode.
 */
export function FrequencyLine({ progress, className }: FrequencyLineProps) {
  const pct = Math.min(1, Math.max(0, progress)) * 100;
  return (
    <div
      role="progressbar"
      aria-label="Segment progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      className={cn("relative h-10 w-full", className)}
    >
      <svg viewBox="0 0 400 40" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
        <defs>
          <clipPath id="wave-aired">
            <rect x="0" y="0" width={4 * pct} height="40" />
          </clipPath>
        </defs>
        <line x1="0" y1="20" x2="400" y2="20" stroke="var(--border)" strokeWidth="1.5" />
        <line
          x1="0"
          y1="20"
          x2="400"
          y2="20"
          stroke="var(--wave-amber)"
          strokeWidth="1.5"
          clipPath="url(#wave-aired)"
        />
      </svg>
    </div>
  );
}
