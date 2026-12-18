import type { Metadata } from "next";
import { CalendarClock } from "lucide-react";
import { EmptyState } from "@/components/empty-state";

export const metadata: Metadata = { title: "Timeline" };

export default function TimelinePage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Timeline</h1>
      <EmptyState
        className="mt-10"
        icon={CalendarClock}
        title="No day programmed yet"
        description="Once the library has audio, the full 24-hour day is built here."
      />
    </>
  );
}
