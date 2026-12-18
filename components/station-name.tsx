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
      Professor Denny
      <span className="block text-foreground/80">
        English Radio<span className="text-amber">.</span>
      </span>
    </span>
  );
}
