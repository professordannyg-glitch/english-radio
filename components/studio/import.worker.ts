// The heavy work of a transcript import, off the page's own thread so the Studio stays responsive (CLAUDE.md §21).
import { pdfLines } from "@/lib/pdf-text";
import { splitScripts } from "@/lib/script-split";
import { alignLines } from "@/lib/voice-align";
import type { ImportJob } from "@/components/studio/import-jobs";

const scope = self as unknown as { onmessage: ((e: MessageEvent<{ id: number; job: ImportJob }>) => void) | null; postMessage(message: unknown): void };

scope.onmessage = async ({ data: { id, job } }) => {
  try {
    const result = job.type === "pdf" ? splitScripts(await pdfLines(new Uint8Array(job.bytes))) : alignLines(job.lines, new Int16Array(job.pcm));
    scope.postMessage({ id, result });
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
