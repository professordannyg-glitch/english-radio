"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { upload } from "@vercel/blob/client";
import { CheckCircle2, CircleAlert, LoaderCircle, Upload } from "lucide-react";
import { registerUpload } from "@/app/studio/library/actions";
import { KIND_LABELS, LEVELLED_KINDS, MAX_UPLOAD_BYTES, UPLOAD_KINDS, blobPathnameFor, type UploadKind } from "@/lib/library";
import { ALL_DAYS, LEVELS, LEVEL_LABELS, dayBit, daysList, type Level, type Weekday } from "@/lib/scheduler";
import { DayPicker } from "@/components/studio/day-picker";
import { cn } from "@/lib/utils";

type ItemStatus = "queued" | "uploading" | "reading" | "done" | "error";
interface QueueItem {
  key: string;
  name: string;
  status: ItemStatus;
  percent: number;
  message?: string;
}

const MULTIPART_FROM_BYTES = 20 * 1024 * 1024;

/** `viewDay`: the Library's day tab. New lessons are preset to that day, so they are added to that day only (§16). */
export function UploadPanel({ className, viewDay = null }: { className?: string; viewDay?: Weekday | null }) {
  const router = useRouter();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<UploadKind>("lesson");
  const [level, setLevel] = useState<Level | "">("beginner");
  // No day is picked at first: a lesson needs its day(s) chosen before files can be dropped (§16).
  const [days, setDays] = useState<number>(viewDay ? dayBit(viewDay) : 0);
  // Switching the day tab presets the upload to that day.
  useEffect(() => {
    if (viewDay) setDays((cur) => (daysList(cur).length > 1 ? cur : dayBit(viewDay)));
  }, [viewDay]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();

  /** Picking one day also shows that day's list below (what will play that day). */
  const pickDays = (next: number) => {
    setDays(next);
    const only = daysList(next);
    if (next === 0 || only.length !== 1) return;
    const url = new URL(window.location.href);
    url.searchParams.set("day", only[0]!);
    router.replace(`${url.pathname}?${url.searchParams.toString()}`, { scroll: false });
  };

  const patch = (key: string, next: Partial<QueueItem>) =>
    setQueue((q) => q.map((item) => (item.key === key ? { ...item, ...next } : item)));

  const needsDays = LEVELLED_KINDS.includes(kind) && days === 0;

  async function handleFiles(fileList: FileList | null) {
    const files = Array.from(fileList ?? []);
    if (files.length === 0 || busy || needsDays) return;
    const batchKind = kind;
    const batchLevel = LEVELLED_KINDS.includes(kind) ? level : "";
    const batchDays = LEVELLED_KINDS.includes(kind) ? days : ALL_DAYS;
    const items = files.map((f, i) => ({ key: `${Date.now()}-${i}-${f.name}`, name: f.name, status: "queued" as const, percent: 0 }));
    setQueue((q) => [...items, ...q].slice(0, 50));
    setBusy(true);

    for (const [i, file] of files.entries()) {
      const key = items[i]!.key;
      if (file.size > MAX_UPLOAD_BYTES) {
        patch(key, { status: "error", message: "Larger than 200 MB." });
        continue;
      }
      try {
        patch(key, { status: "uploading" });
        const blob = await upload(blobPathnameFor(batchKind, file.name), file, {
          access: "public",
          handleUploadUrl: "/api/upload",
          clientPayload: batchKind,
          contentType: file.type || undefined,
          multipart: file.size > MULTIPART_FROM_BYTES,
          onUploadProgress: ({ percentage }) => patch(key, { percent: Math.round(percentage) }),
        });
        patch(key, { status: "reading", percent: 100 });
        const result = await registerUpload({ url: blob.url, kind: batchKind, level: batchLevel, days: batchDays, fileName: file.name });
        if (result.ok) {
          patch(key, { status: "done", message: result.message });
          startTransition(() => router.refresh());
        } else {
          patch(key, { status: "error", message: result.error });
        }
      } catch (error) {
        patch(key, { status: "error", message: error instanceof Error ? error.message : "Upload failed." });
      }
    }
    setBusy(false);
    if (inputRef.current) inputRef.current.value = "";
  }

  return (
    <section aria-label="Upload audio" className={cn("rounded-xl border border-border bg-surface p-4 sm:p-6", className)}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <fieldset className="flex flex-wrap gap-1" disabled={busy}>
          <legend className="sr-only">Upload as</legend>
          {UPLOAD_KINDS.map((k) => (
            <label
              key={k}
              className={cn(
                "cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-200 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
                kind === k ? "border-amber/60 bg-amber/10 text-amber" : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              <input type="radio" name="upload-kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="sr-only" />
              {KIND_LABELS[k]}
            </label>
          ))}
        </fieldset>
        {LEVELLED_KINDS.includes(kind) ? (
          <label className="flex items-center gap-2 text-xs text-muted-foreground sm:ml-auto">
            Level
            <select
              value={level}
              onChange={(e) => setLevel(e.target.value as Level | "")}
              disabled={busy}
              className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-foreground focus:border-amber/60 focus:outline-none"
            >
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {LEVEL_LABELS[l]}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {LEVELLED_KINDS.includes(kind) ? (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <span className="text-xs text-muted-foreground">Airs on</span>
          <DayPicker value={days} onChange={pickDays} disabled={busy} />
        </div>
      ) : null}

      <label
        htmlFor={inputId}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void handleFiles(e.dataTransfer.files);
        }}
        className={cn(
          "mt-4 flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center transition-colors duration-200",
          dragging ? "border-amber bg-amber/5" : "border-border hover:border-amber/50",
          (busy || needsDays) && "pointer-events-none opacity-60",
        )}
      >
        <Upload aria-hidden className="size-5 text-amber" />
        <span className="text-sm font-medium">
          {busy ? "Uploading…" : needsDays ? "First pick the day(s) this lesson airs, above" : `Drop files or choose ${KIND_LABELS[kind].toLowerCase()} to upload`}
        </span>
        <span className="text-xs text-muted-foreground">Best: MP3 mono, 48 kbps (speech) or 64 kbps (music beds). Only audio you own or have a licence to broadcast.</span>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept="audio/*"
          multiple
          disabled={busy || needsDays}
          className="sr-only"
          onChange={(e) => void handleFiles(e.target.files)}
        />
      </label>

      {queue.length > 0 ? (
        <ul aria-live="polite" className="mt-4 flex flex-col gap-2">
          {queue.map((item) => (
            <li key={item.key} className="flex items-center gap-3 text-xs">
              {item.status === "done" ? (
                <CheckCircle2 aria-label="Done" className="size-4 shrink-0 text-amber" />
              ) : item.status === "error" ? (
                <CircleAlert aria-label="Failed" className="size-4 shrink-0 text-destructive" />
              ) : (
                <LoaderCircle aria-label="In progress" className="size-4 shrink-0 animate-spin text-muted-foreground" />
              )}
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              <span className={cn("shrink-0 text-muted-foreground", item.status === "error" && "text-destructive")}>
                {item.status === "uploading"
                  ? `${item.percent}%`
                  : item.status === "reading"
                    ? "Reading length…"
                    : item.status === "queued"
                      ? "Waiting"
                      : item.status === "done"
                        ? "Added"
                        : item.message}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
