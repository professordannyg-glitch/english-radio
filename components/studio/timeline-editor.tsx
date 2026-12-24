"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, ChevronLeft, ChevronRight, Sparkles, Trash2, X, ZoomIn, ZoomOut } from "lucide-react";
import { removeTodayOverride, saveTemplate, saveTodayOverride, setAutoDaily, type SaveResult } from "@/app/studio/timeline/actions";
import { EmptyState } from "@/components/empty-state";
import { ASSET_DRAG_TYPE, TimelineTrack } from "@/components/studio/timeline-track";
import { Button } from "@/components/ui/button";
import { KIND_LABELS } from "@/lib/library";
import {
  autoProgramDay,
  isEveryDay,
  formatClock,
  formatDuration,
  formatHours,
  type AssetInfo,
  type PlannedSlot,
  type SegmentKind,
  LEVEL_LABELS,
  type Level,
  type Week,
} from "@/lib/scheduler";
import { findGaps, findLevelErrors, findOverlaps, levelErrorMessage, moveSlot, placeAsset, removeSlot, totalGapSec } from "@/lib/timeline";
import { specialFits, specialOfDay, specialOfTitle } from "@/lib/specials";
import { specialOnAir } from "@/lib/weeks";
import { cn } from "@/lib/utils";

export interface LibraryItem {
  id: string;
  kind: SegmentKind;
  title: string;
  artist: string | null;
  durationSec: number;
  weight: number;
  level: Level | null;
  /** Weekday mask (§16); 127 = every day. */
  days: number;
  /** 1–4; null = No week: never airs (§19). */
  week: number | null;
  isStationBed: boolean;
  durationLabel: string;
}

export type EditorTarget =
  | { type: "template"; id: string | null; name: string; isDefault: boolean }
  | { type: "today"; hasOverride: boolean };

interface EditorProps {
  target: EditorTarget;
  templates: { id: string; name: string; isDefault: boolean }[];
  initialSlots: PlannedSlot[];
  library: LibraryItem[];
  dayIndex: number;
  todayLabel: string;
  hourLabels: string[];
  /** A today-only override airs instead of the default template until midnight. */
  todayHasOverride: boolean;
  /** Every day is auto-programmed with shuffle-bag rotation (templates then air only if this is turned off). */
  autoDaily: boolean;
  /** Station epoch: today's weekday picks the weekday lessons when auto-programming "Today only". */
  epochUTCms: number;
  /** The active week: auto-program and the item list use only its audio (§19). */
  week: Week;
}

const ZOOMS = [60, 240, 960, 3840];
const field =
  "h-11 rounded-lg border border-border bg-surface px-3 text-sm text-foreground focus:border-amber/60 focus:outline-none";

export function TimelineEditor({ target, templates, initialSlots, library, dayIndex, todayLabel, hourLabels, todayHasOverride, autoDaily, epochUTCms, week }: EditorProps) {
  const router = useRouter();
  const [slots, setSlots] = useState(initialSlots);
  const [dirty, setDirty] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [armedId, setArmedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<SegmentKind | "all">("all");
  const [name, setName] = useState(target.type === "template" ? target.name : "");
  const [makeDefault, setMakeDefault] = useState(target.type === "template" ? target.isDefault : false);
  const [result, setResult] = useState<SaveResult | null>(null);
  const [pending, startTransition] = useTransition();
  const nextId = useRef(0);

  const byId = useMemo(() => new Map(library.map((a) => [a.id, a])), [library]);
  const titles = useMemo(() => new Map(library.map((a) => [a.id, a.title])), [library]);
  const gaps = useMemo(() => findGaps(slots), [slots]);
  const overlaps = useMemo(() => findOverlaps(slots), [slots]);
  // Strict level matching (CLAUDE.md §13): wrong-level items are red and block saving.
  const levelErrors = useMemo(() => findLevelErrors(slots, byId), [slots, byId]);
  const blocked = levelErrors.size > 0;
  const bed = library.find((a) => a.isStationBed) ?? null;
  const selected = slots.find((s) => s.id === selectedId) ?? null;
  const armed = armedId ? (byId.get(armedId) ?? null) : null;

  const update = (next: PlannedSlot[]) => {
    setSlots(next);
    setDirty(true);
    setResult(null);
  };
  const newId = () => `new-${Date.now().toString(36)}-${nextId.current++}`;

  const place = (assetId: string | null, atSec: number) => {
    const asset = byId.get(assetId ?? armedId ?? "");
    if (!asset) return;
    const id = newId();
    update(placeAsset(slots, asset, atSec, id));
    setSelectedId(id);
    setArmedId(null);
  };

  const autoProgram = () => {
    if (!bed) return;
    if (slots.length > 0 && !window.confirm("Replace everything on this timeline with an auto-programmed day?")) return;
    // A template repeats on any weekday, so it uses Every day lessons only; "Today only" also uses today's weekday lessons.
    // On a special day (§22) "Today only" uses the special's audio, like the automatic day.
    const special = target.type === "today" ? specialOnAir(dayIndex, epochUTCms, library) : null;
    const info = (k: SegmentKind): AssetInfo[] =>
      library
        .filter((a) => a.kind === k && (a.week === week || special) && !a.isStationBed && (target.type === "today" || k !== "lesson" || isEveryDay(a.days)))
        .map(({ id, kind, title, artist, durationSec, weight, level, days, week: w }) => ({ id, kind, title, artist, durationSec, weight, level, days, week: w }));
    update(
      autoProgramDay({
        dayIndex,
        epochUTCms,
        week,
        special,
        timeCheck: true,
        lessons: info("lesson"),
        stationIds: info("station_id"),
        phrases: info("phrase"),
        musicBeds: info("music_bed"),
        quotes: info("quote"),
        bed: { id: bed.id, kind: "bed", title: bed.title, artist: null, durationSec: bed.durationSec, weight: 0, level: null },
      }),
    );
    setSelectedId(null);
  };

  const save = (asNew: boolean) =>
    startTransition(async () => {
      let r: SaveResult;
      if (target.type === "today") r = await saveTodayOverride({ slots });
      else r = await saveTemplate({ templateId: asNew ? null : target.id, name, slots, makeDefault });
      setResult(r);
      if (!r.ok) return;
      setDirty(false);
      if (target.type === "template" && r.templateId !== target.id) router.replace(`/studio/timeline?t=${r.templateId}`);
      else router.refresh();
    });

  const switchTarget = (value: string) => {
    if (dirty && !window.confirm("You have unsaved changes. Leave this day without saving?")) return;
    router.push(`/studio/timeline?t=${value}`);
  };

  const visibleLibrary = library.filter(
    (a) =>
      (a.isStationBed || (specialOfTitle(a.title) ? specialFits(a.title, target.type === "today" ? specialOfDay(dayIndex, epochUTCms) : null) : a.week === week)) &&
      (kindFilter === "all" || a.kind === kindFilter) &&
      (!query || `${a.title} ${a.artist ?? ""}`.toLowerCase().includes(query.toLowerCase())),
  );
  const gapSec = totalGapSec(gaps);
  const targetValue = target.type === "today" ? "today" : (target.id ?? "new");

  return (
    <div className="flex flex-col gap-6">
      {/* Toolbar */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">Timeline</h1>
          <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            Editing
            <select value={targetValue} onChange={(e) => switchTarget(e.target.value)} className={cn(field, "min-w-64")}>
              <option value="today">Today only · {todayLabel}</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  Template · {t.name}
                  {t.isDefault ? " (default)" : ""}
                </option>
              ))}
              <option value="new">New template…</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={autoProgram} disabled={!bed || pending} title={bed ? undefined : "Run the seed script to create the station bed first"}>
            <Sparkles />
            Auto-program the whole day
          </Button>
          <Button
            variant="ghost"
            disabled={slots.length === 0 || pending}
            onClick={() => window.confirm("Remove everything from this timeline?") && update([])}
          >
            <Trash2 />
            Clear
          </Button>
        </div>
      </div>

      {/* Status + zoom */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <p aria-live="polite" className={cn(gaps.length ? "text-destructive" : "text-muted-foreground")}>
          {gaps.length === 0
            ? "No gaps. The whole day is programmed."
            : `${gaps.length} gap${gaps.length > 1 ? "s" : ""} · ${formatHours(gapSec)} will air the silent bed`}
          {overlaps.size > 0 ? (
            <span className="text-amber"> · {overlaps.size} overlapping item{overlaps.size > 1 ? "s" : ""} will be pushed later</span>
          ) : null}
        </p>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label="Zoom out" disabled={zoom === 0} onClick={() => setZoom((z) => Math.max(0, z - 1))}>
            <ZoomOut />
          </Button>
          <span className="w-20 text-center text-xs text-muted-foreground">{["24 h", "6 h", "1.5 h", "20 min"][zoom]} view</span>
          <Button variant="ghost" size="icon" aria-label="Zoom in" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))}>
            <ZoomIn />
          </Button>
        </div>
      </div>

      <section aria-label="Daily programming" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan/40 bg-cyan/5 p-4 text-sm">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-foreground">
            {autoDaily ? "Auto-program every day: ON" : "Auto-program every day: OFF"}
          </p>
          <p className="mt-1 text-muted-foreground">
            {autoDaily
              ? "The station programs each day by itself. Every lesson of a level plays once before any repeats, and the rotation continues across days. New uploads join the rotation and air soon. Templates below air only if you turn this off."
              : "The default template repeats every day, so lessons don't rotate across days."}
          </p>
        </div>
        <Button
          size="sm"
          variant={autoDaily ? "outline" : "default"}
          disabled={pending}
          onClick={() =>
            (autoDaily ? window.confirm("Turn off daily auto-programming and repeat the default template every day?") : true) &&
            startTransition(async () => {
              setResult(await setAutoDaily({ on: !autoDaily }));
              router.refresh();
            })
          }
        >
          {autoDaily ? "Repeat the default template instead" : "Turn on daily auto-programming"}
        </Button>
      </section>

      {!autoDaily && target.type === "template" && target.isDefault && todayHasOverride ? (
        <section role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber/60 bg-amber/10 p-4 text-sm text-amber">
          <p>Today is airing a today-only override, so saving this default template changes the station from tomorrow.</p>
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() =>
              window.confirm("Remove today's override so this default template airs now?") &&
              startTransition(async () => {
                setResult(await removeTodayOverride());
                router.refresh();
              })
            }
          >
            Air the default template now
          </Button>
        </section>
      ) : null}

      {blocked ? (
        <section role="alert" className="flex flex-col gap-2 rounded-xl border border-destructive/60 bg-destructive/10 p-4 text-sm text-destructive">
          <p className="font-semibold">
            {levelErrors.size} item{levelErrors.size > 1 ? "s don't" : " doesn't"} match the hour&apos;s level. Saving is blocked until this is fixed.
          </p>
          <ul className="list-disc pl-5 text-xs">
            {slots
              .filter((s) => levelErrors.has(s.id))
              .slice(0, 5)
              .map((s) => (
                <li key={s.id}>
                  {titles.get(s.assetId ?? "") ?? "Audio"}: {levelErrorMessage(s, byId.get(s.assetId ?? ""))}
                </li>
              ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => update(slots.filter((s) => !levelErrors.has(s.id)))}>
              Remove wrong-level items
            </Button>
            <Button size="sm" variant="outline" onClick={autoProgram} disabled={!bed}>
              Auto-program again
            </Button>
          </div>
        </section>
      ) : null}

      {armed ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber/50 bg-amber/10 px-4 py-2.5 text-sm text-amber">
          <span>Tap the timeline to place “{armed.title}”.</span>
          <Button variant="ghost" size="sm" onClick={() => setArmedId(null)}>
            <X /> Cancel
          </Button>
        </div>
      ) : null}

      <TimelineTrack
        slots={slots}
        titles={titles}
        gaps={gaps}
        overlaps={overlaps}
        levelErrors={levelErrors}
        pxPerHour={ZOOMS[zoom]!}
        hourLabels={hourLabels}
        selectedId={selectedId}
        armedTitle={armed?.title ?? null}
        onPlace={place}
        onMove={(id, sec) => update(moveSlot(slots, id, sec))}
        onSelect={setSelectedId}
        onRemove={(id) => {
          update(removeSlot(slots, id));
          setSelectedId(null);
        }}
      />

      {selected ? (
        <section aria-label="Selected item" className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface p-4 text-sm">
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{selected.kind === "time" ? "Live time check" : selected.assetId ? (titles.get(selected.assetId) ?? "Unknown") : "Missing audio"}</p>
            <p className="font-mono text-xs tabular-nums text-muted-foreground">
              {KIND_LABELS[selected.kind]} · {formatClock(selected.startSec)} → {formatClock(selected.startSec + selected.durationSec)} ·{" "}
              {formatDuration(selected.durationSec)}
            </p>
          </div>
          <Button variant="ghost" size="icon" aria-label="Move 5 seconds earlier" onClick={() => update(moveSlot(slots, selected.id, selected.startSec - 5))}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Move 5 seconds later" onClick={() => update(moveSlot(slots, selected.id, selected.startSec + 5))}>
            <ChevronRight />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Remove from timeline"
            onClick={() => {
              update(removeSlot(slots, selected.id));
              setSelectedId(null);
            }}
          >
            <Trash2 />
          </Button>
          <p className="w-full text-xs text-muted-foreground">Drag to move · arrow keys nudge 5 s (Shift: 1 min) · Delete removes</p>
        </section>
      ) : null}

      {/* Save */}
      <section aria-label="Save" className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 sm:flex-row sm:items-end">
        {target.type === "template" ? (
          <>
            <label className="flex flex-1 flex-col gap-1.5 text-xs text-muted-foreground">
              Template name
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Weekday" className={field} />
            </label>
            <label className="flex h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} className="size-4 accent-[var(--wave-amber)]" />
              Default day
            </label>
            <div className="flex gap-2">
              <Button onClick={() => save(false)} disabled={pending || blocked || !name.trim()}>
                {pending ? "Saving…" : target.id ? "Save" : "Create template"}
              </Button>
              {target.id ? (
                <Button variant="outline" onClick={() => save(true)} disabled={pending || blocked || !name.trim()}>
                  Save as new
                </Button>
              ) : null}
            </div>
          </>
        ) : (
          <>
            <p className="flex-1 text-sm text-muted-foreground">
              {target.hasOverride
                ? "Today is airing this override instead of the default template."
                : autoDaily
                  ? "This is today's auto-programmed day. Changes here air today only; tomorrow is auto-programmed again."
                  : "Changes here air today only. Tomorrow follows the default template."}
            </p>
            <div className="flex gap-2">
              <Button onClick={() => save(false)} disabled={pending || blocked}>
                {pending ? "Saving…" : "Save for today"}
              </Button>
              {target.hasOverride ? (
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    startTransition(async () => {
                      setResult(await removeTodayOverride());
                      setDirty(false);
                      router.refresh();
                    })
                  }
                >
                  Remove override
                </Button>
              ) : null}
            </div>
          </>
        )}
      </section>
      {result ? (
        <p role="status" className={cn("-mt-3 text-sm", result.ok ? "text-amber" : "text-destructive")}>
          {result.ok ? result.message : result.error}
        </p>
      ) : null}

      {/* Library */}
      <section aria-label="Library" className="rounded-xl border border-border bg-surface p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="font-medium">Library</h2>
          <div className="flex gap-2">
            <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value as SegmentKind | "all")} aria-label="Filter by kind" className={field}>
              <option value="all">All kinds</option>
              {(Object.keys(KIND_LABELS) as SegmentKind[]).filter((k) => k !== "time").map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search"
              aria-label="Search the library"
              className={cn(field, "w-40 sm:w-56")}
            />
          </div>
        </div>
        {library.length <= 1 ? (
          <EmptyState
            className="mt-4"
            icon={CalendarClock}
            title="Nothing to programme yet"
            description="Upload lessons, station IDs, phrases and invitations in the library, then auto-program or drag them onto the day."
          />
        ) : (
          <>
            <p className="mt-3 text-xs text-muted-foreground">Drag onto the timeline, or tap an item and then tap the timeline.</p>
            <ul className="mt-3 grid max-h-96 gap-1 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {visibleLibrary.slice(0, 300).map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(ASSET_DRAG_TYPE, a.id);
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    onClick={() => setArmedId((cur) => (cur === a.id ? null : a.id))}
                    aria-pressed={armedId === a.id}
                    className={cn(
                      "flex w-full cursor-grab items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors duration-200 active:cursor-grabbing",
                      armedId === a.id ? "border-amber/60 bg-amber/10" : "border-transparent hover:bg-accent",
                    )}
                  >
                    <span className="w-20 shrink-0 truncate text-[10px] uppercase tracking-wide text-muted-foreground">
                      {a.kind === "lesson" && a.level ? LEVEL_LABELS[a.level] : KIND_LABELS[a.kind]}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {a.title}
                      {a.artist ? <span className="text-muted-foreground"> · {a.artist}</span> : null}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-muted-foreground">{a.durationLabel}</span>
                  </button>
                </li>
              ))}
            </ul>
            {visibleLibrary.length > 300 ? <p className="mt-2 text-xs text-muted-foreground">Showing 300 of {visibleLibrary.length}. Search to narrow down.</p> : null}
          </>
        )}
      </section>
    </div>
  );
}
