import Link from "next/link";
import { Radio, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
import { FrequencyLine } from "@/components/player/frequency-line";

export default function ListenerHome() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-6 pb-10 pt-16 sm:pt-24">
      <header className="flex items-center justify-between">
        <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">
          WAVE<span className="text-amber">.</span>
        </h1>
        <span className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1 text-xs font-medium uppercase tracking-widest text-muted-foreground">
          <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground" />
          Off air
        </span>
      </header>

      <section aria-label="Station" className="mt-16 sm:mt-24">
        <FrequencyLine progress={0} />
        <EmptyState
          className="mt-10"
          icon={Radio}
          title="No programme scheduled yet"
          description="The station goes on air as soon as a day is programmed in the studio. Every listener then hears the same moment."
        />
      </section>

      <footer className="mt-auto pt-16">
        <Button asChild variant="ghost" size="sm">
          <Link href="/studio">
            <SlidersHorizontal />
            Studio
          </Link>
        </Button>
      </footer>
    </main>
  );
}
