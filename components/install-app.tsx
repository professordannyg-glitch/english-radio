"use client";

import { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Chrome/Edge/Android event; not in the DOM typings. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

type Mode = "hidden" | "prompt" | "ios";

function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia("(display-mode: standalone)").matches || nav.standalone === true;
}

function isIos(): boolean {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac with touch.
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

/**
 * Registers the service worker and offers "Install the app":
 * a real install button where the browser supports it, and Add to Home Screen steps on iPhone/iPad.
 * Hidden once the app is installed.
 */
export function InstallApp() {
  const [mode, setMode] = useState<Mode>("hidden");
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [showSteps, setShowSteps] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // The station still works without it; only install and the offline page are lost.
      });
    }
    if (isStandalone()) return;
    if (isIos()) setMode("ios");

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as BeforeInstallPromptEvent);
      setMode("prompt");
    };
    const onInstalled = () => setMode("hidden");
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (mode === "hidden") return null;

  if (mode === "prompt") {
    return (
      <Button
        variant="outline"
        size="sm"
        className="mt-6"
        onClick={async () => {
          if (!promptEvent) return;
          await promptEvent.prompt();
          const { outcome } = await promptEvent.userChoice;
          setPromptEvent(null);
          if (outcome === "accepted") setMode("hidden");
        }}
      >
        <Download />
        Install the app
      </Button>
    );
  }

  return (
    <div className="mt-6">
      {showSteps ? (
        <div className="relative max-w-sm rounded-xl border border-border bg-surface/60 p-4 pr-10 text-sm leading-relaxed text-muted-foreground">
          <button
            type="button"
            aria-label="Close the install steps"
            className="absolute right-2 top-2 grid size-8 place-items-center rounded-full hover:bg-white/5"
            onClick={() => setShowSteps(false)}
          >
            <X className="size-4" aria-hidden />
          </button>
          <p className="font-medium text-foreground">Install on iPhone or iPad</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>Open this page in Safari.</li>
            <li>
              Tap <Share className="inline size-4 align-text-bottom" aria-label="Share" /> Share.
            </li>
            <li>Choose “Add to Home Screen”, then “Add”.</li>
          </ol>
        </div>
      ) : (
        <Button variant="outline" size="sm" onClick={() => setShowSteps(true)}>
          <Download />
          Install the app
        </Button>
      )}
    </div>
  );
}
