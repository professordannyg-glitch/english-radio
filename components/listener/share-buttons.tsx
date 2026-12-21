"use client";

import { useEffect, useState } from "react";
import { Check, Link2 } from "lucide-react";
import { copyText } from "@/lib/payment-config";
import { shareLinks } from "@/lib/share";
import type { Level } from "@/lib/scheduler";
import { cn } from "@/lib/utils";

interface Props {
  lessonTitle: string | null;
  level: Level | null;
  className?: string;
}

const pill =
  "inline-flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-200 hover:border-cyan/40 hover:text-foreground";

/** Share the station page with the lesson on air (plain share links: no SDKs, no tracking). */
export function ShareButtons({ lessonTitle, level, className }: Props) {
  const [url, setUrl] = useState("/");
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => setUrl(`${window.location.origin}/`), []);
  useEffect(() => {
    if (copied === "idle") return;
    const t = window.setTimeout(() => setCopied("idle"), 3000);
    return () => window.clearTimeout(t);
  }, [copied]);

  const links = shareLinks({ url, lessonTitle, level });
  const open = { target: "_blank", rel: "noopener noreferrer" } as const;

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Share</span>
      <a className={pill} href={links.whatsapp} {...open} aria-label="Share on WhatsApp">
        WhatsApp
      </a>
      <a className={pill} href={links.facebook} {...open} aria-label="Share on Facebook">
        Facebook
      </a>
      <a className={pill} href={links.x} {...open} aria-label="Share on X">
        X
      </a>
      <button type="button" className={pill} onClick={async () => setCopied((await copyText(links.copy)) ? "copied" : "failed")}>
        {copied === "copied" ? <Check aria-hidden className="size-3.5 text-amber" /> : <Link2 aria-hidden className="size-3.5" />}
        {copied === "copied" ? "Copied!" : copied === "failed" ? "Couldn't copy" : "Copy link"}
      </button>
      <span aria-live="polite" className="sr-only">
        {copied === "copied" ? "Link copied" : ""}
      </span>
    </div>
  );
}
