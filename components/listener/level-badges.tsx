const BADGES = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;

/** CEFR levels the station covers, plus Business English, shown under the home headline. */
export function LevelBadges({ className }: { className?: string }) {
  return (
    <ul aria-label="Levels on air" className={["mt-5 flex flex-wrap gap-2", className].filter(Boolean).join(" ")}>
      {BADGES.map((b) => (
        <li
          key={b}
          className="rounded-full border border-secondary/40 bg-secondary/10 px-3 py-1 font-mono text-xs font-semibold tracking-wide text-secondary"
        >
          {b}
        </li>
      ))}
      <li className="rounded-full border border-amber/40 bg-amber/10 px-3 py-1 text-xs font-semibold text-amber">
        Business English
      </li>
    </ul>
  );
}
