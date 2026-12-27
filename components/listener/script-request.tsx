"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Check, Copy, FileText, X } from "lucide-react";
import { createScriptRequest, type CreateRequestResult } from "@/app/(listener)/actions";
import { Button } from "@/components/ui/button";
import { displayTitle } from "@/lib/display-title";
import { PIX_KEY, PIX_KEY_LABEL, PIX_NAME, copyText } from "@/lib/payment-config";
import { LEVELS, LEVEL_LABELS, cefrLabel, type Level } from "@/lib/scheduler";
import { SCRIPT_OFFERS, SCRIPT_PRICE_LABEL, type PaymentMethod, type ScriptOffer } from "@/lib/script-requests";
import { cn } from "@/lib/utils";

export interface RequestableLesson {
  id: string;
  title: string;
  level: Level;
}

const OPEN_EVENT = "script-request:open";

/** Opens the request form from anywhere on the page (the card, the Now Playing card), optionally with a lesson chosen. */
export function openScriptRequest(lessonId?: string) {
  window.dispatchEvent(new CustomEvent<string | undefined>(OPEN_EVENT, { detail: lessonId }));
}

export function ScriptRequestButton({ lessonId, className, label }: { lessonId?: string; className?: string; label?: string }) {
  return (
    <Button type="button" variant="outline" className={className} onClick={() => openScriptRequest(lessonId)}>
      <FileText />
      {label ?? `Request a Script — ${SCRIPT_PRICE_LABEL}`}
    </Button>
  );
}

/** Card next to the donation card. */
export function ScriptRequestCard({ className }: { className?: string }) {
  return (
    <section aria-labelledby="script-heading" className={cn("glass relative overflow-hidden rounded-3xl p-6 sm:p-8", className)}>
      <span className="grid size-11 place-items-center rounded-full bg-cyan/15 text-cyan ring-1 ring-cyan/30">
        <FileText aria-hidden className="size-5" />
      </span>
      <h2 id="script-heading" className="mt-5 text-xl font-semibold leading-snug tracking-tight sm:text-2xl">
        Read along: get the script of any lesson
      </h2>
      <p lang="pt-BR" className="mt-2 text-base leading-relaxed text-muted-foreground">
        Receba o roteiro de qualquer aula em PDF por e-mail
      </p>
      <p className="mt-3 text-sm text-muted-foreground">PayPal or PIX · sent as a PDF to your email after payment.</p>
      <ul className="mt-4 grid max-w-md grid-cols-2 gap-2">
        {Object.values(SCRIPT_OFFERS).map((o) => (
          <li key={o.name} className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <span className="block text-xs text-muted-foreground">{o.name}</span>
            <span className="block text-lg font-semibold text-amber">{o.usdLabel}</span>
            <span className="block text-sm text-foreground">{o.brlLabel}</span>
          </li>
        ))}
      </ul>
      <ScriptRequestButton className="mt-6" />
    </section>
  );
}

const field =
  "h-11 w-full rounded-xl border border-white/10 bg-background/70 px-3 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-cyan/60 focus:outline-none";

/** The request form (one per page). Step 1: details. Step 2: payment instructions. */
export function ScriptRequestDialog({ lessons }: { lessons: RequestableLesson[] }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [offer, setOffer] = useState<ScriptOffer>("one");
  const [lessonIds, setLessonIds] = useState<string[]>([]);
  const [method, setMethod] = useState<PaymentMethod>("paypal");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Extract<CreateRequestResult, { ok: true }> | null>(null);
  const [email, setEmail] = useState("");
  const [copied, setCopied] = useState<"key" | "note" | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const onOpen = (e: Event) => {
      const wanted = (e as CustomEvent<string | undefined>).detail;
      setLessonIds(wanted && lessons.some((l) => l.id === wanted) ? [wanted] : []);
      setOffer("one");
      setError(null);
      setDone(null);
      dialogRef.current?.showModal();
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, [lessons]);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(null), 3000);
    return () => window.clearTimeout(t);
  }, [copied]);

  const wanted = SCRIPT_OFFERS[offer].scripts;
  const chosen = lessonIds.flatMap((id) => lessons.filter((l) => l.id === id));
  const missing = wanted - chosen.length;
  const choose = (id: string) => setLessonIds((ids) => (offer === "one" ? [id] : ids.includes(id) || ids.length >= wanted ? ids : [...ids, id]));
  const changeOffer = (o: ScriptOffer) => {
    setOffer(o);
    setLessonIds((ids) => ids.slice(0, SCRIPT_OFFERS[o].scripts));
    setError(null);
  };
  const close = () => dialogRef.current?.close();
  const submit = (form: FormData) =>
    startTransition(async () => {
      setError(null);
      const r = await createScriptRequest(Object.fromEntries(form.entries()));
      if (r.ok) setDone(r);
      else setError(r.error);
    });
  const copy = async (what: "key" | "note", text: string) => {
    if (await copyText(text)) setCopied(what);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClick={(e) => e.target === dialogRef.current && close()}
      className="glass m-auto max-h-[92dvh] w-[min(100vw-1.5rem,32rem)] overflow-y-auto rounded-3xl p-0 text-foreground backdrop:bg-[#050b1a]/80 backdrop:backdrop-blur-sm"
    >
      <div className="p-6 sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="text-xl font-semibold tracking-tight">
            {done ? `Almost done: pay to get your ${done.offer === "five" ? "scripts" : "script"}` : "Request a Script"}
          </h2>
          <Button type="button" variant="ghost" size="icon" aria-label="Close" onClick={close} className="-mr-2 -mt-1 shrink-0">
            <X />
          </Button>
        </div>

        {!done ? (
          <form action={submit} className="mt-5 flex flex-col gap-4">
            <fieldset className="text-sm">
              <legend className="mb-1.5 text-muted-foreground">How many scripts?</legend>
              <div className="grid grid-cols-2 gap-2">
                {(Object.keys(SCRIPT_OFFERS) as ScriptOffer[]).map((o) => (
                  <label
                    key={o}
                    className={cn(
                      "cursor-pointer rounded-xl border px-3 py-2.5 text-center transition-colors duration-200 focus-within:ring-2 focus-within:ring-cyan/50",
                      offer === o ? "border-cyan/70 bg-cyan/10 text-cyan" : "border-white/10 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <input type="radio" name="offer" value={o} checked={offer === o} onChange={() => changeOffer(o)} className="sr-only" />
                    <span className="block font-semibold">{SCRIPT_OFFERS[o].name}</span>
                    <span className="block text-xs">
                      {SCRIPT_OFFERS[o].usdLabel} / {SCRIPT_OFFERS[o].brlLabel}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <input type="hidden" name="lessonIds" value={lessonIds.join(",")} />
            <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
              {offer === "one" ? "Lesson" : missing > 0 ? `Lessons: choose ${missing} more` : "Lessons: all five chosen"}
              <select
                required={missing > 0}
                disabled={offer === "five" && missing === 0}
                value={offer === "one" ? (lessonIds[0] ?? "") : ""}
                onChange={(e) => choose(e.target.value)}
                className={field}
              >
                <option value="" disabled>
                  {lessons.length ? offer === "five" && chosen.length > 0 ? "Add another lesson" : "Choose a lesson" : "No lessons available yet"}
                </option>
                {LEVELS.map((level) => {
                  const group = lessons.filter((l) => l.level === level);
                  return group.length ? (
                    <optgroup key={level} label={`${LEVEL_LABELS[level]} · ${cefrLabel(level)}`}>
                      {group.map((l) => (
                        <option key={l.id} value={l.id} disabled={offer === "five" && lessonIds.includes(l.id)}>
                          {displayTitle(l.title)}
                        </option>
                      ))}
                    </optgroup>
                  ) : null;
                })}
              </select>
              {/* A closed list cuts long titles, so the chosen one is written out in full. */}
              {offer === "one" && chosen[0] ? <span className="break-words text-foreground">{displayTitle(chosen[0].title)}</span> : null}
            </label>
            {offer === "five" && chosen.length > 0 ? (
              <ol className="flex flex-col gap-1.5 text-sm">
                {chosen.map((l, i) => (
                  <li key={l.id} className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] py-1 pl-3 pr-1">
                    <span className="min-w-0 flex-1 break-words">
                      {i + 1}. {displayTitle(l.title)}
                    </span>
                    <Button type="button" variant="ghost" size="icon" className="shrink-0" aria-label={`Remove ${displayTitle(l.title)}`} onClick={() => setLessonIds((ids) => ids.filter((id) => id !== l.id))}>
                      <X />
                    </Button>
                  </li>
                ))}
              </ol>
            ) : null}
            <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
              Your name
              <input name="name" required maxLength={80} autoComplete="name" className={field} />
            </label>
            <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
              Your email (the PDF is sent here)
              <input
                name="email"
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={field}
              />
            </label>
            {/* Honeypot: hidden from people, filled by bots. */}
            <input name="website" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" />
            <fieldset className="flex flex-col gap-2 text-sm">
              <legend className="mb-1.5 text-muted-foreground">Pay with</legend>
              <div className="grid grid-cols-2 gap-2">
                {(["paypal", "pix"] as const).map((m) => (
                  <label
                    key={m}
                    className={cn(
                      "flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border text-sm font-medium transition-colors duration-200",
                      method === m ? "border-cyan/70 bg-cyan/10 text-cyan" : "border-white/10 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <input type="radio" name="paymentMethod" value={m} checked={method === m} onChange={() => setMethod(m)} className="sr-only" />
                    {m === "paypal" ? "PayPal" : "PIX"}
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="text-xs leading-relaxed text-muted-foreground">
              You pay {method === "pix" ? SCRIPT_OFFERS[offer].brlLabel : SCRIPT_OFFERS[offer].usdLabel} for {SCRIPT_OFFERS[offer].name}. Your name and email are used only to send {offer === "five" ? "these scripts" : "this script"}. Nothing is charged automatically:
              you pay on the next screen, and the PDF is emailed after Professor Denny confirms your payment.
            </p>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <Button type="submit" className="glow-cyan" disabled={pending || lessons.length === 0 || missing > 0}>
              {pending ? "Saving…" : "Continue to payment"}
            </Button>
          </form>
        ) : (
          <div className="mt-5 flex flex-col gap-4 text-sm">
            <p className="text-muted-foreground">
              Request <span className="font-mono text-foreground">{done.reference}</span> saved for <span className="text-foreground">{done.lessonTitles.map(displayTitle).join("; ")}</span>.
            </p>
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Amount</p>
              <p className="mt-1 text-2xl font-semibold text-amber">{done.paymentMethod === "pix" ? SCRIPT_OFFERS[done.offer].brlLabel : SCRIPT_OFFERS[done.offer].usdLabel}</p>
              <p className="mt-1 text-xs text-muted-foreground">{SCRIPT_OFFERS[done.offer].name}</p>
              <p className="mt-3 text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Payment note (write this)</p>
              <div className="mt-1 flex items-center gap-2">
                <p className="min-w-0 flex-1 break-words font-mono text-xs text-foreground select-all">{done.note}</p>
                <Button type="button" size="sm" variant="ghost" onClick={() => copy("note", done.note)} aria-label="Copy payment note">
                  {copied === "note" ? <Check className="text-amber" /> : <Copy />}
                </Button>
              </div>
            </div>

            {done.paymentMethod === "paypal" && done.paypalUrl ? (
              <Button asChild className="glow-cyan">
                <a href={done.paypalUrl} target="_blank" rel="noopener noreferrer">
                  Pay {SCRIPT_OFFERS[done.offer].usdLabel} with PayPal
                </a>
              </Button>
            ) : (
              <div className="flex flex-col gap-2">
                <Button type="button" className="glow-cyan" onClick={() => copy("key", PIX_KEY)}>
                  {copied === "key" ? <Check /> : <Copy />}
                  {copied === "key" ? "PIX key copied!" : "Copy PIX key"}
                </Button>
                <p className="text-muted-foreground">
                  PIX (phone / celular): <span className="font-mono text-foreground select-all">{PIX_KEY_LABEL}</span> · {PIX_NAME}
                </p>
              </div>
            )}

            <p className="text-xs leading-relaxed text-muted-foreground">
              After Professor Denny confirms your payment, {done.offer === "five" ? "the five script PDFs are" : "the script PDF is"} emailed to <span className="text-foreground">{email}</span>. Keep your
              reference <span className="font-mono">{done.reference}</span> in case you need to ask about it.
            </p>
            <Button type="button" variant="ghost" onClick={close}>
              Close
            </Button>
          </div>
        )}
      </div>
    </dialog>
  );
}
