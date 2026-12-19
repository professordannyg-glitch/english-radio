import type { Level } from "@/lib/scheduler";

/** UI colour classes per level (A1 emerald, A2 cyan, B1–B2 violet, C1–C2 rose). Literal strings so Tailwind sees them. */
export const LEVEL_STYLE: Record<Level, { text: string; chip: string; bar: string; dot: string }> = {
  beginner: {
    text: "text-level-beginner",
    chip: "border-level-beginner/40 bg-level-beginner/10 text-level-beginner",
    bar: "bg-level-beginner",
    dot: "bg-level-beginner",
  },
  elementary: {
    text: "text-level-elementary",
    chip: "border-level-elementary/40 bg-level-elementary/10 text-level-elementary",
    bar: "bg-level-elementary",
    dot: "bg-level-elementary",
  },
  intermediate: {
    text: "text-level-intermediate",
    chip: "border-level-intermediate/40 bg-level-intermediate/10 text-level-intermediate",
    bar: "bg-level-intermediate",
    dot: "bg-level-intermediate",
  },
  advanced: {
    text: "text-level-advanced",
    chip: "border-level-advanced/40 bg-level-advanced/10 text-level-advanced",
    bar: "bg-level-advanced",
    dot: "bg-level-advanced",
  },
};
