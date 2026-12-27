"use client";

import { useActionState, useEffect, useState } from "react";
import { CalendarMinus, Lock, Pencil, Trash2, X } from "lucide-react";
import { deleteAsset, removeFromDay, updateAsset, type ActionResult } from "@/app/studio/library/actions";
import { Button } from "@/components/ui/button";
import { EDIT_KINDS, KIND_LABELS, LEVELLED_KINDS, UPLOAD_KINDS, type UploadKind } from "@/lib/library";
import {
  LEVELS,
  LEVEL_LABELS,
  WEEKDAY_LABELS,
  WEEKDAY_SHORT,
  WEEKS,
  cefrLabel,
  dayBit,
  daysLabel,
  isEveryDay,
  type Level,
  type Weekday,
  type SegmentKind,
} from "@/lib/scheduler";
import { DayPicker } from "@/components/studio/day-picker";
import { LEVEL_STYLE } from "@/lib/level-style";
import { specialOfTitle } from "@/lib/specials";
import { cn } from "@/lib/utils";

export interface AssetRowData {
  id: string;
  kind: SegmentKind;
  level: Level | null;
  /** Weekday mask (§16); 127 = every day. */
  days: number;
  /** 1–4; null = No week: never airs (§19). */
  week: number | null;
  title: string;
  artist: string | null;
  weight: number;
  durationLabel: string;
  isStationBed: boolean;
  /** How many saved timeline slots use this asset. */
  scheduledCount: number;
}

const KIND_STYLES: Record<AssetRowData["kind"], string> = {
  lesson: "bg-amber/10 text-amber",
  station_id: "bg-signal/15 text-signal",
  phrase: "bg-signal/10 text-signal",
  promo: "bg-foreground/10 text-foreground",
  quote: "bg-violet-400/15 text-violet-300",
  music_bed: "bg-muted text-muted-foreground",
  time: "bg-muted text-muted-foreground",
  bed: "bg-muted text-muted-foreground",
};

const field =
  "h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-amber/60 focus:outline-none disabled:opacity-60";

/** `viewDay`: the Library's day tab. In a day view an item's remove button takes it off THAT day only (§16). */
export function AssetRow({ asset, viewDay = null }: { asset: AssetRowData; viewDay?: Weekday | null }) {
  const special = specialOfTitle(asset.title); // airs on its own date only (§22)
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<AssetRowData["kind"]>(asset.kind);
  const [confirming, setConfirming] = useState(false);
  const [days, setDays] = useState<number>(asset.days);
  const [saveState, save, saving] = useActionState<ActionResult | null, FormData>(updateAsset, null);
  const [deleteState, remove, deleting] = useActionState<ActionResult | null, FormData>(deleteAsset, null);
  const [dayState, removeDay, removingDay] = useActionState<ActionResult | null, FormData>(removeFromDay, null);
  const dayMode = viewDay !== null && !asset.isStationBed;
  const lastDay = dayMode && (asset.days & 127) === dayBit(viewDay);

  useEffect(() => {
    if (saveState?.ok) setEditing(false);
  }, [saveState]);

  const levelled = LEVELLED_KINDS.includes(asset.kind as UploadKind);
  /** Warn before a change that would pull scheduled audio out of hours it no longer matches. */
  const confirmLevelChange = (e: React.FormEvent<HTMLFormElement>) => {
    if (asset.scheduledCount === 0 || asset.isStationBed) return;
    const data = new FormData(e.currentTarget);
    const newKind = String(data.get("kind") ?? asset.kind);
    const newLevel = String(data.get("level") ?? "") || null;
    const changed = newKind !== asset.kind || (LEVELLED_KINDS.includes(newKind as UploadKind) && newLevel !== asset.level);
    if (!changed) return;
    const ok = window.confirm(
      `"${asset.title}" is scheduled ${asset.scheduledCount} time${asset.scheduledCount === 1 ? "" : "s"}. ` +
        `Changing its ${newKind !== asset.kind ? "kind" : "level"} removes it from every hour that no longer matches ` +
        `(those minutes air the silent station bed until you run Auto-program again). Continue?`,
    );
    if (!ok) e.preventDefault();
  };

  const error =
    (saveState && !saveState.ok && saveState.error) ||
    (deleteState && !deleteState.ok && deleteState.error) ||
    (dayState && !dayState.ok && dayState.error);

  return (
    <li className={cn("p-4 transition-opacity duration-200", (deleting || removingDay) && "opacity-50")}>
      <div className="flex items-center gap-3">
        <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium", KIND_STYLES[asset.kind])}>
          {KIND_LABELS[asset.kind]}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{asset.title}</p>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {levelled && asset.level ? (
              <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-semibold", LEVEL_STYLE[asset.level].chip)}>
                {LEVEL_LABELS[asset.level]} · {cefrLabel(asset.level)}
              </span>
            ) : levelled ? (
              <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-[11px] font-semibold text-destructive">No level · never airs</span>
            ) : (
              <span className="truncate">{asset.artist ?? (asset.isStationBed ? "Heals gaps, any week" : "Plays in every level")}</span>
            )}
            {asset.isStationBed ? null : special && asset.kind === "music_bed" ? (
              <span className="rounded-full border border-border px-2 py-0.5 text-[11px] font-medium">Song · not used, quotes play instead</span>
            ) : special ? (
              <span className="rounded-full border border-amber/60 bg-amber/10 px-2 py-0.5 text-[11px] font-semibold text-amber">{special.emoji} {special.label} only</span>
            ) : asset.week === null ? (
              <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-[11px] font-semibold text-destructive">No week · never airs</span>
            ) : (
              <span className="rounded-full border border-amber/40 px-2 py-0.5 text-[11px] font-medium text-amber">Week {asset.week}</span>
            )}
            {!asset.isStationBed && (asset.days & 127) === 0 ? (
              <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-[11px] font-semibold text-destructive">No day · never airs</span>
            ) : !asset.isStationBed ? (
              <span
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                  isEveryDay(asset.days) && !dayMode ? "border-border text-muted-foreground" : "border-signal/40 text-signal",
                )}
              >
                {/* In a day view only that day is shown (its other days are managed in their own tabs); All days shows them all. */}
                {dayMode ? WEEKDAY_LABELS[viewDay] : daysLabel(asset.days)}
              </span>
            ) : null}
            {asset.kind === "lesson" ? <span>weight {asset.weight.toFixed(1)}</span> : null}
            {asset.scheduledCount > 0 ? <span>scheduled ×{asset.scheduledCount}</span> : null}
          </p>
        </div>
        <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{asset.durationLabel}</span>
        <Button
          variant="ghost"
          size="icon"
          aria-label={editing ? `Close editor for ${asset.title}` : `Edit ${asset.title}`}
          aria-expanded={editing}
          onClick={() => setEditing((v) => !v)}
        >
          {editing ? <X /> : <Pencil />}
        </Button>
        {asset.isStationBed ? (
          <span className="grid size-11 place-items-center text-muted-foreground" title="The station bed can't be deleted">
            <Lock aria-label="Protected" className="size-4" />
          </span>
        ) : dayMode && confirming ? (
          <form action={removeDay} className="flex items-center gap-1">
            <input type="hidden" name="id" value={asset.id} />
            <input type="hidden" name="day" value={viewDay} />
            <Button
              type="submit"
              size="sm"
              className="bg-destructive text-white shadow-none hover:bg-destructive/90"
              disabled={removingDay}
              title={lastDay ? "Its only day: it stops airing until you pick another day" : `It stays on its other days`}
            >
              Remove from {WEEKDAY_SHORT[viewDay]}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </form>
        ) : dayMode ? (
          <Button variant="ghost" size="icon" aria-label={`Remove ${asset.title} from ${WEEKDAY_LABELS[viewDay]}`} title={`Remove from ${WEEKDAY_LABELS[viewDay]} only`} onClick={() => setConfirming(true)}>
            <CalendarMinus />
          </Button>
        ) : confirming ? (
          <form action={remove} className="flex items-center gap-1">
            <input type="hidden" name="id" value={asset.id} />
            <Button type="submit" size="sm" className="bg-destructive text-white shadow-none hover:bg-destructive/90" disabled={deleting}>
              Delete
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <Button variant="ghost" size="icon" aria-label={`Delete ${asset.title}`} onClick={() => setConfirming(true)}>
            <Trash2 />
          </Button>
        )}
      </div>

      {editing ? (
        <form action={save} onSubmit={confirmLevelChange} className="mt-4 grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="id" value={asset.id} />
          <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            Title
            <input name="title" defaultValue={asset.title} required maxLength={200} className={field} />
          </label>
          <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            Speaker / notes
            <input name="artist" defaultValue={asset.artist ?? ""} maxLength={200} disabled={asset.isStationBed} className={field} />
          </label>
          <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            Kind
            {asset.isStationBed ? (
              <input value={KIND_LABELS.bed} disabled className={field} readOnly />
            ) : (
              <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as UploadKind)} className={field}>
                {(asset.kind === "music_bed" ? EDIT_KINDS : UPLOAD_KINDS).map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABELS[k]}
                  </option>
                ))}
              </select>
            )}
          </label>
          {LEVELLED_KINDS.includes(kind as UploadKind) ? (
            <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
              Level
              <select name="level" defaultValue={asset.level ?? ""} required className={field}>
                <option value="" disabled>
                  Choose a level (required)
                </option>
                {LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {LEVEL_LABELS[l]}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {asset.isStationBed ? null : (
            <>
              <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                Week
                <select name="week" defaultValue={asset.week ?? ""} className={field}>
                  <option value="">No week (kept, never airs)</option>
                  {WEEKS.map((w) => (
                    <option key={w} value={w}>
                      Week {w}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-col gap-1.5 text-xs text-muted-foreground sm:col-span-2">
                Airs on{LEVELLED_KINDS.includes(kind as UploadKind) ? " (in its level's hours only)" : ""}
                <DayPicker name="days" value={days} onChange={setDays} />
              </div>
            </>
          )}
          <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            Rotation weight (0 = never auto-programmed; any other value = in the rotation)
            <input
              name="weight"
              type="number"
              min={0}
              max={2}
              step={0.1}
              defaultValue={asset.weight}
              disabled={asset.isStationBed}
              className={field}
            />
          </label>
          {asset.isStationBed ? (
            <>
              <input type="hidden" name="kind" value="music_bed" />
              <input type="hidden" name="weight" value="0" />
            </>
          ) : null}
          <div className="flex items-center gap-2 sm:col-span-2">
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {saveState?.ok && saveState.message && saveState.message !== "Saved" ? (
        <p role="status" className="mt-3 text-xs text-amber">
          {saveState.message}
        </p>
      ) : null}
      {dayMode && confirming && lastDay ? (
        <p role="status" className="mt-3 text-xs text-amber">
          {WEEKDAY_LABELS[viewDay]} is its only day: after this it doesn&apos;t air until you pick another day (the file stays, under All days).
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </li>
  );
}
