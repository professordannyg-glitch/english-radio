"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { DAY_SEC, LEVEL_LABELS, levelAt, type Level, type PlannedSlot, type SegmentKind } from "@/lib/scheduler";
import { snapSec, type TimelineGap } from "@/lib/timeline";
import { cn } from "@/lib/utils";

export const ASSET_DRAG_TYPE = "application/x-wave-asset";

const BLOCK_STYLES: Record<SegmentKind, string> = {
  lesson: "border-amber/50 bg-amber/15 text-amber",
  station_id: "border-signal/60 bg-signal/20 text-signal",
  phrase: "border-signal/40 bg-signal/10 text-signal",
  promo: "border-foreground/30 bg-foreground/10 text-foreground",
  quote: "border-violet-400/50 bg-violet-400/15 text-violet-300",
  music_bed: "border-border bg-muted text-muted-foreground",
  bed: "border-border bg-muted text-muted-foreground",
  time: "border-cyan/60 bg-cyan/15 text-cyan",
};
const OVERVIEW_STYLES: Record<SegmentKind, string> = {
  lesson: "bg-amber/70",
  station_id: "bg-signal",
  phrase: "bg-signal/60",
  promo: "bg-foreground/60",
  quote: "bg-violet-400/70",
  music_bed: "bg-muted-foreground/60",
  bed: "bg-muted-foreground/40",
  time: "bg-cyan",
};
/** Level bands under the ruler: one hue strength per level, so the 4-hour cycle is visible at a glance. */
const LEVEL_BAND: Record<Level, string> = {
  beginner: "bg-amber/10 text-amber",
  elementary: "bg-amber/20 text-amber",
  intermediate: "bg-signal/15 text-signal",
  advanced: "bg-signal/25 text-signal",
};

export interface TrackProps {
  slots: PlannedSlot[];
  titles: ReadonlyMap<string, string>;
  gaps: TimelineGap[];
  overlaps: ReadonlySet<string>;
  /** Slots whose level doesn't match their hour: drawn red (saving is blocked). */
  levelErrors: ReadonlySet<string>;
  pxPerHour: number;
  hourLabels: string[];
  selectedId: string | null;
  armedTitle: string | null;
  onPlace: (assetId: string | null, atSec: number) => void;
  onMove: (id: string, startSec: number) => void;
  onSelect: (id: string | null) => void;
  onRemove: (id: string) => void;
}

export function TimelineTrack(props: TrackProps) {
  const { slots, titles, gaps, overlaps, levelErrors, pxPerHour, hourLabels, selectedId, armedTitle } = props;
  const pxPerSec = pxPerHour / 3600;
  const width = Math.round(DAY_SEC * pxPerSec);
  const scrollRef = useRef<HTMLDivElement>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; startX: number; orig: number; moved: boolean } | null>(null);
  const [preview, setPreview] = useState<{ id: string; startSec: number } | null>(null);
  const [dropSec, setDropSec] = useState<number | null>(null);
  const [view, setView] = useState({ left: 0, width: 1 });

  const secAt = (clientX: number) => {
    const rect = laneRef.current!.getBoundingClientRect();
    return snapSec((clientX - rect.left) / pxPerSec);
  };

  const syncView = () => {
    const el = scrollRef.current;
    if (el) setView({ left: el.scrollLeft / el.scrollWidth, width: el.clientWidth / el.scrollWidth });
  };
  useEffect(() => {
    syncView();
    window.addEventListener("resize", syncView);
    return () => window.removeEventListener("resize", syncView);
  }, [pxPerHour]);

  // Keep the selected block in view (e.g. after keyboard nudges or zoom changes).
  useEffect(() => {
    if (!selectedId) return;
    document.getElementById(`slot-${selectedId}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selectedId, pxPerHour]);

  const jumpTo = (fraction: number) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ left: fraction * el.scrollWidth - el.clientWidth / 2, behavior: "smooth" });
  };

  const onBlockPointerDown = (e: PointerEvent<HTMLButtonElement>, slot: PlannedSlot) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: slot.id, startX: e.clientX, orig: slot.startSec, moved: false };
    props.onSelect(slot.id);
  };
  const onBlockPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    if (!d.moved && Math.abs(dx) < 4) return;
    d.moved = true;
    setPreview({ id: d.id, startSec: snapSec(d.orig + dx / pxPerSec) });
  };
  const onBlockPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    drag.current = null;
    setPreview(null);
    if (d?.moved) props.onMove(d.id, snapSec(d.orig + (e.clientX - d.startX) / pxPerSec));
  };
  const onBlockKeyDown = (e: KeyboardEvent<HTMLButtonElement>, slot: PlannedSlot) => {
    const step = e.shiftKey ? 60 : 5;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      props.onMove(slot.id, slot.startSec + (e.key === "ArrowLeft" ? -step : step));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      props.onRemove(slot.id);
    } else if (e.key === "Escape") {
      props.onSelect(null);
    }
  };

  const hours = Array.from({ length: 24 }, (_, h) => h);
  const quarters = pxPerHour >= 240;

  return (
    <div className="flex flex-col gap-3">
      {/* Whole-day overview: click to jump. */}
      <div
        role="slider"
        tabIndex={0}
        aria-label="Day overview. Use arrow keys or click to move through the day."
        aria-valuemin={0}
        aria-valuemax={24}
        aria-valuenow={Math.round(view.left * 24)}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          jumpTo((e.clientX - r.left) / r.width);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            jumpTo(view.left + view.width / 2 + (e.key === "ArrowLeft" ? -1 : 1) / 24);
          }
        }}
        className="relative h-7 cursor-pointer overflow-hidden rounded-md border border-border bg-background"
      >
        {slots.map((s) => (
          <span
            key={s.id}
            className={cn("absolute inset-y-1", s.assetId || s.kind === "time" ? OVERVIEW_STYLES[s.kind] : "bg-destructive/60")}
            style={{ left: `${(s.startSec / DAY_SEC) * 100}%`, width: `${Math.max((s.durationSec / DAY_SEC) * 100, 0.05)}%` }}
          />
        ))}
        {gaps.map((g) => (
          <span
            key={`og-${g.startSec}`}
            className="absolute inset-y-0 bg-destructive/70"
            style={{ left: `${(g.startSec / DAY_SEC) * 100}%`, width: `${Math.max(((g.endSec - g.startSec) / DAY_SEC) * 100, 0.1)}%` }}
          />
        ))}
        <span
          aria-hidden
          className="absolute inset-y-0 rounded-sm border-2 border-foreground/70"
          style={{ left: `${view.left * 100}%`, width: `${Math.min(view.width, 1) * 100}%` }}
        />
      </div>

      <div ref={scrollRef} onScroll={syncView} className="overflow-x-auto rounded-xl border border-border bg-background pb-2">
        <div style={{ width }} className="relative">
          {/* Ruler */}
          <div aria-hidden className="relative h-8 border-b border-border">
            {hours.map((h) => (
              <div key={h} className="absolute inset-y-0" style={{ left: h * pxPerHour }}>
                <div className="h-full border-l border-border" />
                <span className="absolute left-1.5 top-1.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                  {hourLabels[h]}
                </span>
                {quarters
                  ? [1, 2, 3].map((q) => (
                      <div key={q} className="absolute bottom-0 h-2 border-l border-border" style={{ left: (q * pxPerHour) / 4 }} />
                    ))
                  : null}
              </div>
            ))}
          </div>

          {/* Level bands */}
          <div aria-hidden className="relative h-5 border-b border-border">
            {hours.map((h) => {
              const level = levelAt(h * 3600);
              return (
                <div
                  key={h}
                  className={cn("absolute inset-y-0 overflow-hidden border-l border-background px-1.5 text-[10px] font-medium leading-5", LEVEL_BAND[level])}
                  style={{ left: h * pxPerHour, width: pxPerHour }}
                >
                  {pxPerHour >= 240 ? LEVEL_LABELS[level] : LEVEL_LABELS[level].slice(0, 3)}
                </div>
              );
            })}
          </div>

          {/* Lane */}
          <div
            ref={laneRef}
            role="group"
            aria-label={armedTitle ? `Timeline. Click to place ${armedTitle}.` : "Timeline"}
            onClick={(e) => {
              if (armedTitle) props.onPlace(null, secAt(e.clientX));
              else props.onSelect(null);
            }}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(ASSET_DRAG_TYPE)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
              setDropSec(secAt(e.clientX));
            }}
            onDragLeave={() => setDropSec(null)}
            onDrop={(e) => {
              e.preventDefault();
              setDropSec(null);
              const id = e.dataTransfer.getData(ASSET_DRAG_TYPE);
              if (id) props.onPlace(id, secAt(e.clientX));
            }}
            className={cn("relative h-20", armedTitle && "cursor-copy")}
          >
            {hours.map((h) => (
              <div key={h} aria-hidden className="absolute inset-y-0 border-l border-border/50" style={{ left: h * pxPerHour }} />
            ))}

            {gaps.map((g) => (
              <div
                key={`g-${g.startSec}`}
                title="Gap: airs the silent station bed"
                className="absolute inset-y-2 rounded-md border border-dashed border-destructive/70 bg-destructive/15"
                style={{ left: g.startSec * pxPerSec, width: Math.max((g.endSec - g.startSec) * pxPerSec, 2) }}
              />
            ))}

            {slots.map((s) => {
              const start = preview?.id === s.id ? preview.startSec : s.startSec;
              const w = Math.max(s.durationSec * pxPerSec, 3);
              const title = s.kind === "time" ? "Live time check" : s.assetId ? (titles.get(s.assetId) ?? "Unknown") : "Missing audio · airs the bed";
              const selected = s.id === selectedId;
              return (
                <button
                  key={s.id}
                  id={`slot-${s.id}`}
                  type="button"
                  aria-label={`${title}${overlaps.has(s.id) ? ", overlaps the item before it" : ""}${levelErrors.has(s.id) ? ", wrong level for this hour" : ""}`}
                  aria-pressed={selected}
                  onPointerDown={(e) => onBlockPointerDown(e, s)}
                  onPointerMove={onBlockPointerMove}
                  onPointerUp={onBlockPointerUp}
                  onPointerCancel={() => {
                    drag.current = null;
                    setPreview(null);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => onBlockKeyDown(e, s)}
                  className={cn(
                    "absolute inset-y-2 touch-none overflow-hidden rounded-md border px-1.5 text-left text-[11px] leading-tight transition-shadow duration-200",
                    s.assetId || s.kind === "time" ? BLOCK_STYLES[s.kind] : "border-dashed border-destructive bg-destructive/10 text-destructive",
                    levelErrors.has(s.id) && "z-10 bg-destructive/40 ring-2 ring-destructive text-white",
                    overlaps.has(s.id) && "bg-[repeating-linear-gradient(135deg,transparent_0_6px,rgb(245_165_36/0.25)_6px_12px)]",
                    selected && "z-10 ring-2 ring-foreground",
                    preview?.id === s.id && "z-20 opacity-90 shadow-lg",
                  )}
                  style={{ left: start * pxPerSec, width: w }}
                >
                  {w > 36 ? <span className="line-clamp-3 pt-1">{title}</span> : null}
                </button>
              );
            })}

            {dropSec !== null ? (
              <div aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-amber" style={{ left: dropSec * pxPerSec }} />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
