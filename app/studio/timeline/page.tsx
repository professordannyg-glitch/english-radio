import type { Metadata } from "next";
import { asc, eq } from "drizzle-orm";
import { WeekPlan, type WeekLesson } from "@/components/studio/week-plan";
import {
  TimelineEditor,
  type EditorTarget,
  type LibraryItem,
} from "@/components/studio/timeline-editor";
import { autoDailyEnabled, ensureAutoDay } from "@/lib/auto-days";
import { getDb, schema } from "@/lib/db";
import { specialOfTitle } from "@/lib/specials";
import { ensureWeekChanges } from "@/lib/week-state";
import { weekAt } from "@/lib/weeks";
import { serverEnv } from "@/lib/env";
import {
  dayClock,
  formatDuration,
  formatStationDate,
  formatStationTime,
  lessonCapacitySec,
  weekdayOf,
  type PlannedSlot,
} from "@/lib/scheduler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Timeline" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadSlots(templateId: string): Promise<PlannedSlot[]> {
  const rows = await getDb()
    .select()
    .from(schema.templateSegments)
    .where(eq(schema.templateSegments.templateId, templateId))
    .orderBy(asc(schema.templateSegments.position));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    assetId: r.assetId,
    startSec: r.startSec,
    durationSec: r.durationSec,
  }));
}

export default async function TimelinePage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string }>;
}) {
  const { t } = await searchParams;
  const station = serverEnv.station();
  const { dayIndex, secondsOfDay } = dayClock(Date.now(), station.epochUTCms);
  const db = getDb();

  const [templates, [override], assets, autoDaily, weekChanges] = await Promise.all([
    db
      .select({
        id: schema.templates.id,
        name: schema.templates.name,
        isDefault: schema.templates.isDefault,
      })
      .from(schema.templates)
      .where(eq(schema.templates.isOverride, false))
      .orderBy(asc(schema.templates.name)),
    db
      .select({ templateId: schema.dayOverrides.templateId })
      .from(schema.dayOverrides)
      .where(eq(schema.dayOverrides.dayIndex, dayIndex))
      .limit(1),
    db.select().from(schema.assets).orderBy(asc(schema.assets.title)),
    autoDailyEnabled(),
    ensureWeekChanges(dayIndex),
  ]);
  // The day is built from the active week only (§19).
  const week = weekAt(weekChanges, dayIndex, secondsOfDay);
  const defaultTemplate = templates.find((x) => x.isDefault) ?? null;

  let target: EditorTarget;
  let initialSlots: PlannedSlot[] = [];
  if (t === "today") {
    target = { type: "today", hasOverride: Boolean(override) };
    // What airs today: an override, else today's auto day (rotation), else the default template.
    const autoDay =
      !override && autoDaily ? await ensureAutoDay(dayIndex) : null;
    const source = override?.templateId ?? autoDay ?? defaultTemplate?.id;
    if (source) initialSlots = await loadSlots(source);
  } else {
    const chosen =
      t === "new"
        ? null
        : ((t && UUID.test(t)
            ? templates.find((x) => x.id === t)
            : undefined) ??
          defaultTemplate ??
          templates[0] ??
          null);
    target = {
      type: "template",
      id: chosen?.id ?? null,
      name: chosen?.name ?? "",
      isDefault: chosen?.isDefault ?? false,
    };
    if (chosen) initialSlots = await loadSlots(chosen.id);
  }

  const library: LibraryItem[] = assets.map((a) => ({
    id: a.id,
    kind: a.kind,
    title: a.title,
    artist: a.artist,
    durationSec: a.durationSec,
    weight: a.weight,
    level: a.level,
    days: a.days,
    week: a.week,
    isStationBed: a.isStationBed,
    durationLabel: formatDuration(a.durationSec),
  }));

  const weekLessons: WeekLesson[] = assets
    .filter((a) => a.kind === "lesson" && a.week === week && specialOfTitle(a.title) === null)
    .map((a) => ({
      id: a.id,
      kind: a.kind,
      title: a.title,
      level: a.level,
      days: a.days,
      weight: a.weight,
      durationSec: a.durationSec,
      durationLabel: formatDuration(a.durationSec),
    }));
  const asInfo = (kind: "station_id" | "phrase") =>
    assets
      .filter((a) => a.kind === kind && a.week === week && a.weight > 0 && a.durationSec > 0)
      .map((a) => ({ ...a, artist: a.artist ?? null }));
  const lessonRoomSec = lessonCapacitySec(asInfo("station_id"), asInfo("phrase"), true);

  return (
    <>
      <WeekPlan
        lessons={weekLessons}
        today={weekdayOf(dayIndex, station.epochUTCms)}
        lessonRoomSec={lessonRoomSec}
        week={week}
      />
      <TimelineEditor
        key={`${target.type}-${target.type === "template" ? target.id : dayIndex}`}
        target={target}
        todayHasOverride={Boolean(override)}
        autoDaily={autoDaily}
        templates={templates}
        initialSlots={initialSlots}
        library={library}
        week={week}
        dayIndex={dayIndex}
        todayLabel={formatStationDate(
          dayIndex,
          station.epochUTCms,
          station.timeZone,
        )}
        hourLabels={Array.from({ length: 24 }, (_, h) =>
          formatStationTime(
            dayIndex,
            h * 3600,
            station.epochUTCms,
            station.timeZone,
          ),
        )}
        epochUTCms={station.epochUTCms}
      />
    </>
  );
}
