import { cn } from "@/lib/utils";

/** Red ON AIR badge with a pulsing dot. */
export function OnAirBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 rounded-full border border-onair/50 bg-onair/15 px-3 py-1 text-xs font-bold uppercase tracking-[0.2em] text-red-300",
        className,
      )}
    >
      <span aria-hidden className="size-2 rounded-full bg-onair animate-onair" />
      On air
    </span>
  );
}
