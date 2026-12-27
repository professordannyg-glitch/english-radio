import type { Metadata } from "next";
import Link from "next/link";
import { FileText } from "lucide-react";
import { count, desc, eq } from "drizzle-orm";
import { EmptyState } from "@/components/empty-state";
import { RequestRow, type RequestRowData } from "@/components/studio/request-row";
import { getDb, schema } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { REQUEST_STATUSES, REQUEST_STATUS_LABELS, type RequestStatus } from "@/lib/script-requests";
import { cn } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Script Requests" };

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status: raw } = await searchParams;
  const status = REQUEST_STATUSES.includes(raw as RequestStatus) ? (raw as RequestStatus) : null;
  const db = getDb();
  const { timeZone } = serverEnv.station();
  const [rows, counts] = await Promise.all([
    db
      .select()
      .from(schema.scriptRequests)
      .where(status ? eq(schema.scriptRequests.status, status) : undefined)
      .orderBy(desc(schema.scriptRequests.createdAt))
      .limit(500),
    db.select({ status: schema.scriptRequests.status, n: count() }).from(schema.scriptRequests).groupBy(schema.scriptRequests.status),
  ]);
  const countOf = (s: RequestStatus) => counts.find((c) => c.status === s)?.n ?? 0;
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const data: RequestRowData[] = rows.map((r) => ({
    id: r.id,
    reference: r.reference,
    createdLabel: fmt.format(r.createdAt),
    name: r.name,
    email: r.email,
    lessonTitle: r.lessonTitle,
    lessonLevel: r.lessonLevel,
    paymentMethod: r.paymentMethod,
    status: r.status,
    priceUsd: r.priceUsd,
  }));
  const tabs: (RequestStatus | null)[] = [null, ...REQUEST_STATUSES];

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Script Requests</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Check your PayPal or bank app for a payment with the request&apos;s reference (e.g. SR-7KQ2M) in the note, then press <b>Paid</b>. Email the
        PDF (the <b>Email</b> button opens your mail app with the address and subject filled in; attach the PDF), then press <b>Sent</b>.
      </p>

      <nav aria-label="Filter by status" className="mt-6 flex flex-wrap gap-1">
        {tabs.map((t) => (
          <Link
            key={t ?? "all"}
            href={t ? `/studio/requests?status=${t}` : "/studio/requests"}
            aria-current={status === t ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-200",
              status === t ? "border-amber/60 bg-amber/10 text-amber" : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            {t ? `${REQUEST_STATUS_LABELS[t]} (${countOf(t)})` : `All (${counts.reduce((n, c) => n + c.n, 0)})`}
          </Link>
        ))}
      </nav>

      {data.length === 0 ? (
        <EmptyState
          className="mt-10"
          icon={FileText}
          title={status ? "Nothing here" : "No script requests yet"}
          description="When a listener requests a script, it appears here with their name, email, lesson and payment method."
        />
      ) : (
        <ul className="mt-6 divide-y divide-border rounded-xl border border-border bg-surface">
          {data.map((r) => (
            <RequestRow key={r.id} request={r} />
          ))}
        </ul>
      )}
    </>
  );
}
