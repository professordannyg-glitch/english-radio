"use client";

import { useState, useTransition } from "react";
import { Mail, Undo2 } from "lucide-react";
import { changeRequestStatus } from "@/app/studio/requests/actions";
import { Button } from "@/components/ui/button";
import { LEVEL_STYLE } from "@/lib/level-style";
import { LEVEL_LABELS, type Level } from "@/lib/scheduler";
import { PAYMENT_METHOD_LABELS, REQUEST_STATUS_LABELS, type PaymentMethod, type RequestStatus, type StatusAction } from "@/lib/script-requests";
import { cn } from "@/lib/utils";

export interface RequestRowData {
  id: string;
  reference: string;
  createdLabel: string;
  name: string;
  email: string;
  lessonTitle: string;
  lessonLevel: Level | null;
  paymentMethod: PaymentMethod;
  status: RequestStatus;
}

const STATUS_STYLE: Record<RequestStatus, string> = {
  pending_payment: "border-amber/50 bg-amber/10 text-amber",
  paid: "border-cyan/50 bg-cyan/10 text-cyan",
  sent: "border-emerald-400/50 bg-emerald-400/10 text-emerald-300",
};

export function RequestRow({ request: r }: { request: RequestRowData }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const act = (action: StatusAction) =>
    startTransition(async () => {
      const res = await changeRequestStatus(r.id, action);
      setError(res.ok ? null : res.error);
    });
  const mailto = `mailto:${encodeURIComponent(r.email)}?subject=${encodeURIComponent(`Your script: ${r.lessonTitle} (${r.reference})`)}&body=${encodeURIComponent(
    `Hi ${r.name},\n\nThank you for your payment. Your script for "${r.lessonTitle}" is attached.\n\nHappy learning!\nProfessor Denny English Radio`,
  )}`;

  return (
    <li className={cn("flex flex-col gap-3 p-4 transition-opacity duration-200 sm:flex-row sm:items-center", pending && "opacity-60")}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("rounded-full border px-2.5 py-0.5 text-[11px] font-semibold", STATUS_STYLE[r.status])}>{REQUEST_STATUS_LABELS[r.status]}</span>
          <span className="font-mono text-xs text-muted-foreground">{r.reference}</span>
          <span className="text-xs text-muted-foreground">{r.createdLabel}</span>
          <span className="text-xs text-muted-foreground">· {PAYMENT_METHOD_LABELS[r.paymentMethod]}</span>
        </div>
        <p className="mt-1.5 truncate text-sm font-medium">
          {r.lessonTitle}
          {r.lessonLevel ? (
            <span className={cn("ml-2 rounded-full border px-2 py-0.5 align-middle text-[10px] font-semibold", LEVEL_STYLE[r.lessonLevel].chip)}>
              {LEVEL_LABELS[r.lessonLevel]}
            </span>
          ) : null}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {r.name} · <span className="select-all">{r.email}</span>
        </p>
        {error ? (
          <p role="alert" className="mt-1 text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {r.status === "pending_payment" ? (
          <Button size="sm" disabled={pending} onClick={() => act("mark_paid")}>
            Paid
          </Button>
        ) : null}
        {r.status !== "pending_payment" ? (
          <Button asChild size="sm" variant="outline">
            <a href={mailto}>
              <Mail /> Email
            </a>
          </Button>
        ) : null}
        {r.status === "paid" ? (
          <Button size="sm" disabled={pending} onClick={() => act("mark_sent")}>
            Sent
          </Button>
        ) : null}
        {r.status !== "pending_payment" ? (
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => act("undo")} aria-label={`Undo: back to ${r.status === "sent" ? "Paid" : "Pending payment"}`}>
            <Undo2 />
          </Button>
        ) : null}
      </div>
    </li>
  );
}
