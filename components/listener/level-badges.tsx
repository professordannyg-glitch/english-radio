import { cn } from "@/lib/utils";

const BADGES = [
  { label: "A1", className: "border-level-beginner/45 bg-level-beginner/10 text-level-beginner" },
  { label: "A2", className: "border-level-elementary/45 bg-level-elementary/10 text-level-elementary" },
  { label: "B1", className: "border-level-intermediate/45 bg-level-intermediate/10 text-level-intermediate" },
  { label: "B2", className: "border-level-intermediate/45 bg-level-intermediate/10 text-level-intermediate" },
  { label: "C1", className: "border-level-advanced/45 bg-level-advanced/10 text-level-advanced" },
  { label: "C2", className: "border-level-advanced/45 bg-level-advanced/10 text-level-advanced" },
] as const;

/** CEFR levels the station covers, plus Business English, as colourful pills under the headline. */
export function LevelBadges({ className }: { className?: string }) {
  return (
    <ul aria-label="Levels on air" className={cn("flex flex-wrap gap-2", className)}>
      {BADGES.map((b) => (
        <li
          key={b.label}
          className={cn(
            "rounded-full border px-3 py-1 font-mono text-xs font-semibold tracking-wide transition-transform duration-200 ease-wave hover:-translate-y-0.5",
            b.className,
          )}
        >
          {b.label}
        </li>
      ))}
      <li className="rounded-full border border-amber/45 bg-amber/10 px-3 py-1 text-xs font-semibold text-amber transition-transform duration-200 ease-wave hover:-translate-y-0.5">
        Business English
      </li>
    </ul>
  );
}
