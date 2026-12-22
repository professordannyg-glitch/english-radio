"use client";

import { useState, useTransition } from "react";
import { confirmSync, importWeek, startWeek, type WeekActionResult } from "@/app/studio/weeks/actions";
import { Button } from "@/components/ui/button";

function useWeekAction() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<WeekActionResult | null>(null);
  const run = (fn: () => Promise<WeekActionResult>) =>
    start(async () => {
      try {
        setResult(await fn());
      } catch {
        setResult({ ok: false, error: "That didn't work. Check your connection and try again." });
      }
    });
  return { pending, result, run };
}

function Outcome({ pending, result }: { pending: boolean; result: WeekActionResult | null }) {
  if (pending) return <p className="mt-2 text-xs text-muted-foreground">Working…</p>;
  if (!result) return null;
  return (
    <p role={result.ok ? "status" : "alert"} className={result.ok ? "mt-2 text-xs text-amber" : "mt-2 text-xs text-destructive"}>
      {result.ok ? result.message : result.error}
    </p>
  );
}

/** Under a preview: confirms the sync by ear, for a transcript the automatic check could not prove. */
export function ConfirmSync({ assetId }: { assetId: string }) {
  const { pending, result, run } = useWeekAction();
  return (
    <div className="mt-4">
      <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => confirmSync(assetId))}>
        I listened: the sync is exact
      </Button>
      <Outcome pending={pending} result={result} />
    </div>
  );
}

/** One week's buttons (§19): start it by hand, or import its prepared transcripts. */
export function WeekControls({
  week,
  active,
  canStart,
  scriptFiles,
}: {
  week: number;
  active: boolean;
  /** False when a day and level has no lessons: the week can't be started, even by hand. */
  canStart: boolean;
  /** Prepared script files for this week. */
  scriptFiles: number;
}) {
  const { pending, result, run } = useWeekAction();

  const startNow = () => {
    if (!window.confirm(`Start Week ${week} at the next full hour? The current week stops then, and next Monday continues from Week ${week}.`)) return;
    run(async () => {
      const first = await startWeek({ week, confirmed: false });
      if (first.ok || !first.needsConfirm) return first;
      if (!window.confirm(`${first.error}\n\nStart it anyway?`)) return first;
      return startWeek({ week, confirmed: true });
    });
  };
  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2">
        {active ? null : (
          <Button size="sm" variant="outline" disabled={pending || !canStart} onClick={startNow} title={canStart ? undefined : "Some days and levels have no lessons"}>
            Start this week by hand
          </Button>
        )}
        {scriptFiles > 0 ? (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => importWeek(week))}>
            Import transcripts
          </Button>
        ) : null}
      </div>
      <Outcome pending={pending} result={result} />
    </div>
  );
}
