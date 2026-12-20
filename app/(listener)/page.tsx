import Link from "next/link";
import { Radio, SlidersHorizontal } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { InstallApp } from "@/components/install-app";
import { DonateCard } from "@/components/listener/donate-card";
import { ScriptRequestCard, ScriptRequestDialog } from "@/components/listener/script-request";
import { getLessonCatalog } from "@/lib/lesson-catalog";
import { HeroVisual } from "@/components/listener/hero-visual";
import { LevelBadges } from "@/components/listener/level-badges";
import { OnAirBadge } from "@/components/listener/on-air-badge";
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
  const [schedule, lessons] = await Promise.all([getPlayerSchedule(dayClock(serverNowUTCms, epochUTCms).dayIndex), getLessonCatalog()]);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-5 pb-28 pt-10 sm:px-6 sm:pt-16">
      <header className="animate-rise-in">
        <div className="flex items-center justify-between gap-4">
          {schedule ? <OnAirBadge /> : <span />}
          <HeroVisual className="size-20 shrink-0 sm:size-28" />
        </div>
        <h1 className="mt-4 text-[2.6rem] sm:text-6xl">
          <StationName />
        </h1>
        <p className="mt-5 max-w-md text-base font-medium leading-relaxed text-foreground/85 sm:text-lg">
          Free English Radio <span className="text-cyan">—</span> 24/7 <span className="text-cyan">—</span> Beginner to Advanced
        </p>
        <LevelBadges className="mt-5" />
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

      <div className="mt-14 grid gap-6">
        <DonateCard />
        <ScriptRequestCard />
      </div>
      <ScriptRequestDialog lessons={lessons} />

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
