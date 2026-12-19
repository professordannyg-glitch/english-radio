import Link from "next/link";
import { Radio, SlidersHorizontal } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { InstallApp } from "@/components/install-app";
import { DonateCard } from "@/components/listener/donate-card";
import { LevelBadges } from "@/components/listener/level-badges";
import { StationPlayer } from "@/components/player/station-player";
import { StationName } from "@/components/station-name";
import { Button } from "@/components/ui/button";
import { serverEnv } from "@/lib/env";
import { dayClock } from "@/lib/scheduler";
import { getPlayerSchedule } from "@/lib/station";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function ListenerHome() {
  const { epochUTCms } = serverEnv.station();
  const serverNowUTCms = Date.now();
  const schedule = await getPlayerSchedule(dayClock(serverNowUTCms, epochUTCms).dayIndex);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-6 pb-10 pt-14 sm:pt-20">
      <header>
        <h1 className="text-4xl sm:text-5xl">
          <StationName />
        </h1>
        <p className="mt-5 max-w-md text-base leading-relaxed text-muted-foreground">
          Free English radio for learners everywhere: beginner to advanced, 24 hours a day.
        </p>
        <LevelBadges />
        <InstallApp />
      </header>

      {schedule ? (
        <StationPlayer initial={schedule} serverNowUTCms={serverNowUTCms} epochUTCms={epochUTCms} />
      ) : (
        <EmptyState
          className="mt-14"
          icon={Radio}
          title="We're getting the studio ready"
          description="The station goes on air as soon as the first day is programmed. Every listener then hears the same moment."
        />
      )}

      <DonateCard className="mt-14" />

      <footer className="mt-auto flex flex-wrap items-center justify-between gap-4 pt-16 text-sm text-muted-foreground">
        <p>A free station by Professor Denny, an English teacher in Brazil.</p>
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
