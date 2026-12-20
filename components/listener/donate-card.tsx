"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PAYPAL_DONATE_URL, PIX_KEY, PIX_KEY_LABEL, PIX_NAME, copyText } from "@/lib/payment-config";

/** Listener donation card: PayPal link and a PIX key that copies with one tap. */
export function DonateCard({ className }: { className?: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (status === "idle") return;
    const t = window.setTimeout(() => setStatus("idle"), 4000);
    return () => window.clearTimeout(t);
  }, [status]);

  return (
    <section
      aria-labelledby="donate-heading"
      className={[
        "glass relative overflow-hidden rounded-3xl p-6 sm:p-8 before:pointer-events-none before:absolute before:-right-16 before:-top-16 before:size-48 before:rounded-full before:bg-amber/20 before:blur-3xl",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <span className="relative grid size-11 place-items-center rounded-full bg-amber/15 text-amber ring-1 ring-amber/30">
        <Heart aria-hidden className="size-5" />
      </span>
      <h2 id="donate-heading" className="mt-5 text-xl font-semibold leading-snug tracking-tight sm:text-2xl">
        Keep your free English radio LIVE — donate any amount
      </h2>
      <p lang="pt-BR" className="mt-2 text-base leading-relaxed text-muted-foreground">
        Mantenha sua rádio de inglês gratuita no ar — doe qualquer valor
      </p>

      <div className="mt-6 flex flex-wrap gap-3">
        <Button asChild className="glow-cyan">
          <a href={PAYPAL_DONATE_URL} target="_blank" rel="noopener noreferrer">
            Donate with PayPal
          </a>
        </Button>
        <Button
          variant="outline"
          onClick={async () => setStatus((await copyText(PIX_KEY)) ? "copied" : "failed")}
        >
          {status === "copied" ? <Check className="text-amber" /> : <Copy />}
          {status === "copied" ? "PIX key copied!" : "Copy PIX key"}
        </Button>
      </div>

      <p className="mt-4 text-sm text-muted-foreground">
        PIX (phone / celular): <span className="font-mono text-foreground select-all">{PIX_KEY_LABEL}</span> · {PIX_NAME}
      </p>
      <p aria-live="polite" className="mt-1 min-h-5 text-sm">
        {status === "copied" ? (
          <span className="text-amber">
            Copied! Paste it in your bank app. <span lang="pt-BR">Copiado! Cole no app do seu banco.</span>
          </span>
        ) : status === "failed" ? (
          <span className="text-muted-foreground">Couldn&apos;t copy automatically. Select the key above and copy it.</span>
        ) : null}
      </p>
    </section>
  );
}
