"use client";
import { Button } from "@/components/ui/button";

/** Shown when a Studio page can't read the database (§25). The station itself keeps playing from its backup. */
export default function StudioError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-xl space-y-4 py-16 text-center">
      <h1 className="text-2xl font-semibold">The Studio can&apos;t open right now</h1>
      <p className="text-muted-foreground">
        The database isn&apos;t answering, most likely because its monthly limit was used up. Nothing was deleted, and the radio keeps playing from its backup. Please don&apos;t upload anything until this page opens again.
      </p>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
