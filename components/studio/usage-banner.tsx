import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { getDb } from "@/lib/db";
import { loadUsage, usageState } from "@/lib/db-usage";

/** On every Studio page (§26): a warning at half of any of the free database's limits. Nothing is shown below that. */
export async function UsageBanner() {
  let state;
  try {
    state = usageState(await loadUsage(getDb()));
  } catch {
    return null;
  }
  if (state.level === "ok") return null;
  const top = state.parts.reduce((a, b) => (b.share > a.share ? b : a));
  const alarm = state.level === "alarm";
  return (
    <div role="alert" className={`mb-4 flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${alarm ? "border-destructive/60 bg-destructive/10 text-destructive" : "border-amber/60 bg-amber/10 text-amber"}`}>
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <p>
        <span className="font-semibold">{Math.round(top.share * 100)}% of the free database is used ({top.label.toLowerCase()}).</span>{" "}
        {alarm ? "Please don't upload or import anything more for now." : "The radio is fine. Upload only what you need this month."}{" "}
        <Link href="/studio/database" className="underline underline-offset-4">
          See the numbers
        </Link>
      </p>
    </div>
  );
}
