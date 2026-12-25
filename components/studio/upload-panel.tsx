"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { upload } from "@vercel/blob/client";
import { CheckCircle2, CircleAlert, LoaderCircle, Upload } from "lucide-react";
import { finishUploads, registerUpload } from "@/app/studio/library/actions";
import { KIND_LABELS, LEVELLED_KINDS, MAX_UPLOAD_BYTES, UPLOAD_KINDS, blobPathnameFor, filedAs, nameMismatch, type UploadKind } from "@/lib/library";
import { ALL_DAYS, LEVELS, LEVEL_LABELS, WEEKS, dayBit, daysLabel, daysList, type Level, type Week, type Weekday } from "@/lib/scheduler";
import { DayPicker } from "@/components/studio/day-picker";
import { filedByName, mp3sInZip, zipPlace } from "@/lib/week-zip";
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

/** `viewWeek` / `viewDay`: the Library's tabs. New files are preset to that week and day, so they go only there (§16, §19). */
export function UploadPanel({ className, viewWeek, viewDay = null }: { className?: string; viewWeek: Week | null; viewDay?: Weekday | null }) {
  const router = useRouter();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<UploadKind>("lesson");
  const [level, setLevel] = useState<Level | "">("beginner");
  const [week, setWeek] = useState<Week | null>(viewWeek);
  useEffect(() => setWeek(viewWeek), [viewWeek]);
  // Without a day tab no day is picked: every file needs its day(s) chosen before files can be dropped (§16).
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
    show("day", only[0]!);
  };
  const show = (param: "day" | "week", value: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set(param, value);
    router.replace(`${url.pathname}?${url.searchParams.toString()}`, { scroll: false });
  };
  /** Picking a week also shows that week's list below. */
  const pickWeek = (w: Week) => {
    setWeek(w);
    show("week", String(w));
  };

  const patch = (key: string, next: Partial<QueueItem>) =>
    setQueue((q) => q.map((item) => (item.key === key ? { ...item, ...next } : item)));

  const needsDays = days === 0 || week === null;

  /** One audio to upload: `open` unpacks it from its zip only when its turn comes. */
  interface Job {
    name: string;
    size: number;
    kind: UploadKind;
    level: Level | null;
    days: number;
    week: Week | null;
    problem?: string;
    open: () => Promise<File>;
  }

  /** Plain files take the panel's choices. A zip's files are filed by their names, and by the week and day in the zip's name (§24). */
  async function jobsOf(files: readonly File[]): Promise<Job[]> {
    const jobs: Job[] = [];
    for (const file of files) {
      if (!/\.zip$/i.test(file.name)) {
        const filed = filedAs(kind, LEVELLED_KINDS.includes(kind) ? level || null : null, [file.name]);
        const problem = needsDays ? "First pick the week and day(s), above." : (nameMismatch(file.name, filed.kind, filed.level) ?? undefined);
        jobs.push({ name: file.name, size: file.size, kind, level: filed.level, days, week, problem, open: async () => file });
        continue;
      }
      const place = zipPlace(file.name);
      const zipWeek = place.week ?? week;
      const zipDays = place.day ? dayBit(place.day) : days;
      const where = zipWeek === null || zipDays === 0 ? "The zip's name doesn't say the week and day: pick them above first." : undefined;
      try {
        const entries = await mp3sInZip(file);
        for (const e of entries) {
          const filed = filedByName(e.name);
          if (filed === "skip") continue; // background music no longer airs
          jobs.push({
            name: e.name, size: e.size, kind: filed?.kind ?? "lesson", level: filed?.level ?? null, week: zipWeek,
            days: filed?.kind === "quote" ? ALL_DAYS : zipDays,
            problem: filed ? where : "The file's name doesn't say what it is.",
            open: e.open,
          });
        }
        if (entries.length === 0) jobs.push({ name: file.name, size: 0, kind, level: null, days, week, problem: "No MP3 in this zip: nothing to add.", open: async () => file });
      } catch (error) {
        jobs.push({ name: file.name, size: 0, kind, level: null, days, week, problem: error instanceof Error ? error.message : "This zip can't be read.", open: async () => file });
      }
    }
    return jobs;
  }

  async function handleFiles(fileList: FileList | null) {
    const files = Array.from(fileList ?? []);
    if (files.length === 0 || busy) return;
    setBusy(true);
    const jobs = await jobsOf(files);
    const stamp = Date.now();
    const keyOf = (i: number) => `${stamp}-${i}`;
    setQueue((q) => [...jobs.map((j, i) => ({ key: keyOf(i), name: j.name, status: "queued" as const, percent: 0 })), ...q].slice(0, 2000));

    let added = 0;
    for (const [i, job] of jobs.entries()) {
      const key = keyOf(i);
      const problem = job.problem ?? (job.size > MAX_UPLOAD_BYTES ? "Larger than 200 MB." : null);
      if (problem || job.week === null) {
        patch(key, { status: "error", message: problem ?? "Pick a week." });
        continue;
      }
      try {
        patch(key, { status: "uploading" });
        const file = await job.open();
        const blob = await upload(blobPathnameFor(job.kind, file.name), file, {
          access: "public",
          handleUploadUrl: "/api/upload",
          clientPayload: job.kind,
          contentType: file.type || undefined,
          multipart: file.size > MULTIPART_FROM_BYTES,
          onUploadProgress: ({ percentage }) => patch(key, { percent: Math.round(percentage) }),
        });
        patch(key, { status: "reading", percent: 100 });
        const result = await registerUpload({ url: blob.url, kind: job.kind, level: job.level ?? "", days: job.days, week: job.week, fileName: file.name });
        if (result.ok) {
          patch(key, { status: "done", message: result.message });
          added++;
        } else {
          patch(key, { status: "error", message: result.error });
        }
      } catch (error) {
        patch(key, { status: "error", message: error instanceof Error ? error.message : "Upload failed." });
      }
    }
    // One refresh for all of them: it reads the whole Library, and the free database counts every read (§25).
    if (added > 0) {
      try {
        await finishUploads();
      } catch (error) {
        console.error("The files are saved, but the pages could not be refreshed:", error);
      }
    }
    startTransition(() => router.refresh());
    setBusy(false);
    if (inputRef.current) inputRef.current.value = "";
  }

  // Closing the page would stop the uploads: the browser asks first.
  useEffect(() => {
    if (!busy) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [busy]);
  const count = (s: ItemStatus) => queue.filter((q) => q.status === s).length;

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
              <input type="radio" name="upload-kind" value={k} checked={kind === k} onChange={() => { setKind(k); if (k === "quote") setDays(ALL_DAYS); }} className="sr-only" />
              {KIND_LABELS[k]}
            </label>
          ))}
        </fieldset>
        {LEVELLED_KINDS.includes(kind) ? (
          <label className="flex items-center gap-2 text-xs text-muted-foreground sm:ml-auto">
            {kind === "quote" ? "Level (if the file name has none)" : "Level"}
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
      <fieldset disabled={busy} className="mt-3 flex flex-wrap items-center gap-1">
        <legend className="sr-only">Week</legend>
        <span aria-hidden className="mr-1 w-14 text-xs text-muted-foreground">Week</span>
        {WEEKS.map((w) => (
          <label
            key={w}
            className={cn(
              "cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-200 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
              week === w ? "border-amber/60 bg-amber/10 text-amber" : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            <input type="radio" name="upload-week" value={w} checked={week === w} onChange={() => pickWeek(w)} className="sr-only" />
            Week {w}
          </label>
        ))}
        {week === null ? <span className="ml-1 text-xs text-destructive">Pick a week</span> : null}
      </fieldset>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <span className="mr-1 w-14 text-xs text-muted-foreground">Airs on</span>
        <DayPicker value={days} onChange={pickDays} disabled={busy} />
      </div>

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
          busy && "pointer-events-none opacity-60",
        )}
      >
        <Upload aria-hidden className="size-5 text-amber" />
        <span className="text-sm font-medium">
          {busy ? "Uploading…" : needsDays ? "Drop a week's zip files here. For MP3s, first pick the week and day(s), above" : `Drop files here: ${KIND_LABELS[kind]}, Week ${week}, ${daysLabel(days)}${kind === "quote" ? ", level from each file name" : LEVELLED_KINDS.includes(kind) && level ? `, ${LEVEL_LABELS[level]}` : ""}`}
        </span>
        <span className="text-xs text-muted-foreground">Zip files are filed by their names: week, day, kind and level. Best: MP3 mono, 48 kbps. Only audio you own or have a licence to broadcast.</span>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept="audio/*,.zip"
          multiple
          disabled={busy}
          className="sr-only"
          onChange={(e) => void handleFiles(e.target.files)}
        />
      </label>

      {queue.length > 1 ? (
        <p role="status" className="mt-4 text-sm">
          {count("done")} of {queue.length} added{count("error") ? <span className="text-destructive"> · {count("error")} not added</span> : null}
          {busy ? <span className="text-muted-foreground"> · keep this page open</span> : null}
        </p>
      ) : null}
      {queue.length > 0 ? (
        <ul aria-live={queue.length > 50 ? "off" : "polite"} className="mt-4 flex max-h-96 flex-col gap-2 overflow-y-auto">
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
                        ? (item.message ?? "Added")
                        : item.message}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
