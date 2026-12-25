"use client";

import { useState } from "react";
import { copyOld, type CopyActionResult } from "@/app/studio/database/actions";
import { Button } from "@/components/ui/button";

export function CopyOldDatabase() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CopyActionResult | null>(null);
  const run = async () => {
    setBusy(true);
    try {
      let r: CopyActionResult;
      do {
        r = await copyOld();
        setResult(r);
      } while (r.state === "more");
    } catch {
      setResult({ state: "failed", message: "That didn't work. Check your connection and press the button again." });
    }
    setBusy(false);
  };
  return (
    <div className="mt-4">
      <Button onClick={run} disabled={busy}>
        {busy ? "Copying… keep this page open" : "Copy the old database now"}
      </Button>
      {result ? (
        <p role={result.state === "failed" ? "alert" : "status"} className={result.state === "failed" ? "mt-3 text-sm text-destructive" : "mt-3 text-sm text-amber"}>
          {result.message}
        </p>
      ) : null}
    </div>
  );
}
