import type { Metadata } from "next";
import { WifiOff } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { StationName } from "@/components/station-name";

export const dynamic = "force-static";
export const metadata: Metadata = { title: "Offline" };

/** Shown by the service worker when the app opens without a connection. */
export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-6 pb-10 pt-14 sm:pt-20">
      <h1 className="text-4xl sm:text-5xl">
        <StationName />
      </h1>
      <EmptyState
        className="mt-14"
        icon={WifiOff}
        title="You're offline"
        description="The station plays live, so it needs an internet connection. Connect, then reload to join the broadcast."
        action={
          // A full page load on purpose: client navigation can't recover from the offline fallback.
          // eslint-disable-next-line @next/next/no-html-link-for-pages
          <a
            href="/"
            className="inline-flex h-10 items-center rounded-full bg-amber px-5 text-sm font-medium text-background"
          >
            Try again
          </a>
        }
      />
    </main>
  );
}
