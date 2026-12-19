import { cn } from "@/lib/utils";

/** The station name in the display face. `compact` is for headers. */
export function StationName({ compact = false, className }: { compact?: boolean; className?: string }) {
  if (compact) {
    return (
      <span className={cn("font-display font-bold tracking-tight", className)}>
        Prof. Denny Radio<span className="text-amber">.</span>
      </span>
    );
  }
  return (
    <span className={cn("block font-display font-bold leading-[0.95] tracking-tight", className)}>
      {/* Two visual lines; screen readers get the name in one piece. */}
      <span className="sr-only">Professor Denny English Radio</span>
      <span aria-hidden>
        Professor Denny
        <span className="block bg-gradient-to-r from-cyan via-sky-300 to-cyan bg-clip-text text-transparent">
          English Radio<span className="text-amber">.</span>
        </span>
      </span>
    </span>
  );
}
