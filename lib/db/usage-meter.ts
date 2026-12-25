// Counts the rows Turso says it read and wrote, from its own answers (CLAUDE.md §26). Pure bookkeeping: it never
// changes or delays an answer, and an answer it can't read is simply not counted.
export interface RowCount {
  read: number;
  written: number;
}

/** Counted rows are added to the month's total in the database once there are this many. */
const STORE_FROM = 5_000;
let store: (() => Promise<void>) | null = null;
let storing = false;
/** Where the counts go (set where the database is opened). */
export function storeUsageWith(fn: () => Promise<void>): void {
  store = fn;
}

const pending: RowCount = { read: 0, written: 0 };

/** Adds up every rows_read / rows_written in one answer of Turso's HTTP protocol. */
export function rowsIn(answer: unknown): RowCount {
  const sum: RowCount = { read: 0, written: 0 };
  const visit = (node: unknown, depth: number) => {
    if (node === null || typeof node !== "object" || depth > 7) return;
    if (Array.isArray(node)) {
      for (const n of node) visit(n, depth + 1);
      return;
    }
    const o = node as Record<string, unknown>;
    if (typeof o.rows_read === "number") sum.read += o.rows_read;
    if (typeof o.rows_written === "number") sum.written += o.rows_written;
    for (const k of ["results", "response", "result", "step_results"]) visit(o[k], depth + 1);
  };
  visit(answer, 0);
  return sum;
}

export function countUsage(real: typeof fetch): typeof fetch {
  return async (input, init) => {
    const res = await real(input, init);
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return res;
    const text = await res.text();
    try {
      const rows = rowsIn(JSON.parse(text));
      pending.read += rows.read;
      pending.written += rows.written;
    } catch {
      // Not counted.
    }
    if (store && !storing && pending.read + pending.written >= STORE_FROM) {
      storing = true;
      await store().catch(() => {});
      storing = false;
    }
    return new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
}

/** What was counted since the last call. */
export function takeUsage(): RowCount {
  const out = { ...pending };
  pending.read = 0;
  pending.written = 0;
  return out;
}

export function giveBack(rows: RowCount): void {
  pending.read += rows.read;
  pending.written += rows.written;
}
