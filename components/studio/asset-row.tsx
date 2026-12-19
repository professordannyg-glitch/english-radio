"use client";

import { useActionState, useEffect, useState } from "react";
import { Lock, Pencil, Trash2, X } from "lucide-react";
import { deleteAsset, updateAsset, type ActionResult } from "@/app/studio/library/actions";
import { Button } from "@/components/ui/button";
import { KIND_LABELS, LEVELLED_KINDS, UPLOAD_KINDS, type UploadKind } from "@/lib/library";
import { LEVELS, LEVEL_LABELS, type Level } from "@/lib/scheduler";
import { cn } from "@/lib/utils";

export interface AssetRowData {
  id: string;
  kind: UploadKind | "promo" | "bed";
  level: Level | null;
  title: string;
  artist: string | null;
  weight: number;
  durationLabel: string;
  isStationBed: boolean;
}

const KIND_STYLES: Record<AssetRowData["kind"], string> = {
  lesson: "bg-amber/10 text-amber",
  station_id: "bg-signal/15 text-signal",
  phrase: "bg-signal/10 text-signal",
  promo: "bg-foreground/10 text-foreground",
  music_bed: "bg-muted text-muted-foreground",
  bed: "bg-muted text-muted-foreground",
};

const field =
  "h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:border-amber/60 focus:outline-none disabled:opacity-60";

export function AssetRow({ asset }: { asset: AssetRowData }) {
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<AssetRowData["kind"]>(asset.kind);
  const [confirming, setConfirming] = useState(false);
  const [saveState, save, saving] = useActionState<ActionResult | null, FormData>(updateAsset, null);
  const [deleteState, remove, deleting] = useActionState<ActionResult | null, FormData>(deleteAsset, null);

  useEffect(() => {
    if (saveState?.ok) setEditing(false);
  }, [saveState]);

  const error = (saveState && !saveState.ok && saveState.error) || (deleteState && !deleteState.ok && deleteState.error);

  return (
    <li className={cn("p-4 transition-opacity duration-200", deleting && "opacity-50")}>
      <div className="flex items-center gap-3">
        <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium", KIND_STYLES[asset.kind])}>
          {KIND_LABELS[asset.kind]}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{asset.title}</p>
          <p className="truncate text-xs text-muted-foreground">
            {asset.level ? LEVEL_LABELS[asset.level] : LEVELLED_KINDS.includes(asset.kind as UploadKind) ? "Any level" : (asset.artist ?? "—")}
            {asset.kind === "lesson" ? ` · weight ${asset.weight.toFixed(1)}` : ""}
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
        <form action={save} className="mt-4 grid gap-3 sm:grid-cols-2">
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
                {UPLOAD_KINDS.map((k) => (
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
              <select name="level" defaultValue={asset.level ?? ""} className={field}>
                <option value="">Any level</option>
                {LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {LEVEL_LABELS[l]}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            Rotation weight (0 = never auto-programmed, 2 = favourite)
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
              <input type="hidden" name="kind" value="lesson" />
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

      {error ? (
        <p role="alert" className="mt-3 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </li>
  );
}
