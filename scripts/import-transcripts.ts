// Imports the prepared lesson scripts in data/transcripts/*.json into lesson_transcripts (CLAUDE.md §18.11, §19), then
// prints what each week holds. Runs on every Vercel build from deploy-setup (after migrations) and is safe to repeat.
// The rules (never overwrite, never guess, never touch audio) live in lib/transcript-store.ts.
// Run by hand: node --env-file-if-exists=.env.local scripts/import-transcripts.ts [--dry]
// (plain Node with type stripping, so imports are relative with .ts extensions)
import { list } from "@vercel/blob";
import { and, eq, gt, ne } from "drizzle-orm";
import { openDatabase } from "../lib/db/client.ts";
import { flushUsage } from "../lib/db-usage.ts";
import * as schema from "../lib/db/schema.ts";
import { readStationConfig } from "../lib/env.ts";
import { quoteTitle } from "../lib/quotes.ts";
import { LEVELS, levelAt, WEEKDAYS, WEEKDAY_SHORT, WEEKS, auditFillers, auditRepeats, buildDay, dayClock, dayFits, validateDay, weekFits, weekdayOf } from "../lib/scheduler.ts";
import { SPECIALS, songOfTitle, specialOfDay, specialOfTitle } from "../lib/specials.ts";
import { isWeek, missingMondays, programDay, totalMinutes, weekReadiness, weeksOfDay, type TranscriptFacts, type WeekSource } from "../lib/weeks.ts";
import { importTranscripts, readImportFiles } from "../lib/transcript-store.ts";

const log = (line: string) => console.log(`[transcripts] ${line}`);

async function main() {
  const files = readImportFiles();
  for (const { name, file } of files) log(`${name}: ${file.lessons.length} scripts (${file.special ?? `week ${file.week ?? 1}`}, ${file.level}, ${file.weekday})`);
  if (process.argv.includes("--dry") || files.length === 0) return;
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) {
    log("TURSO_DATABASE_URL is not set: skipping the import.");
    return;
  }
  const { db } = openDatabase(url, process.env.TURSO_AUTH_TOKEN);
  const sum = await importTranscripts(db, files, { log });
  log(`✓ ${sum.saved} new transcript(s) saved, ${sum.retimed} re-timed, ${sum.repaired} with broken letters corrected, ${sum.proven} proven in sync, ${sum.kept} already there, ${sum.unmatched} unmatched, ${sum.ambiguous} ambiguous, ${sum.failed} failed`);

  if (sum.saved + sum.retimed + sum.repaired + sum.proven > 0) {
    // New transcripts (or proofs) can make the next week ready: days and week decisions after today are made again.
    const today = dayClock(Date.now(), readStationConfig().epochUTCms).dayIndex;
    const future = await db.select({ templateId: schema.stationDays.templateId }).from(schema.stationDays).where(gt(schema.stationDays.dayIndex, today));
    for (const f of future) await db.delete(schema.templates).where(eq(schema.templates.id, f.templateId));
    await db.delete(schema.stationWeeks).where(and(gt(schema.stationWeeks.dayIndex, today), ne(schema.stationWeeks.source, "manual")));
  }

  // What each week holds (the only way to check it from the build log).
  const { assets: a, lessonTranscripts: t } = schema;
  const [assets, scripts, weeks, settings] = await Promise.all([
    db.select({ id: a.id, title: a.title, artist: a.artist, kind: a.kind, level: a.level, days: a.days, week: a.week, durationSec: a.durationSec, weight: a.weight, url: a.blobUrl, sizeBytes: a.sizeBytes, createdAt: a.createdAt }).from(a).where(eq(a.isStationBed, false)),
    db.select({ assetId: t.assetId, estimated: t.estimatedLines, version: t.version, proven: t.syncProvenVersion, portuguese: t.hasPortuguese }).from(t),
    db.select().from(schema.stationWeeks),
    db.select({ on: schema.stationSettings.autoDaily }).from(schema.stationSettings).limit(1),
  ]);
  const facts = new Map<string, TranscriptFacts>(scripts.map((s) => [s.assetId, { portuguese: s.portuguese, proven: s.estimated === 0 && s.proven === s.version }]));
  const has = new Map(scripts.map((s) => [s.assetId, s.estimated]));
  // Special days (§22): what they hold, and a rehearsal of those days and the normal day after them on the live Library.
  const lessons = assets.filter((a) => a.kind === "lesson" && specialOfTitle(a.title) === null);
  const station = readStationConfig().epochUTCms;
  const now = dayClock(Date.now(), station).dayIndex;
  const [bed] = await db.select().from(a).where(eq(a.isStationBed, true)).limit(1);
  for (const s of SPECIALS) {
    const mine = assets.filter((x) => specialOfTitle(x.title)?.id === s.id);
    const n = (k: string) => mine.filter((x) => x.kind === k).length;
    const own = mine.filter((x) => x.kind === "lesson");
    log(`${s.label}: ${LEVELS.map((l) => `${l} ${own.filter((x) => x.level === l).length}`).join(", ")} lessons; ${own.filter((x) => facts.get(x.id)?.proven && facts.get(x.id)?.portuguese).length} of ${own.length} with a proven transcript; ${n("station_id")} station IDs, ${n("phrase")} phrases, ${n("quote")} quotes, ${n("music_bed")} songs`);
  }
  // Choir songs (§22), one line each: the log cuts long lines.
  for (const x of assets.filter((y) => /choir/i.test(y.title) || songOfTitle(y.title))) {
    const song = songOfTitle(x.title);
    log(`Song: ${x.title} [${x.durationSec} s, days ${x.days}, ${x.kind}] ${song ? `airs on ${song.special.date}` : "NOT RECOGNIZED"}`);
  }
  if (bed) {
    const changes = weeks.flatMap((w) => (isWeek(w.week) ? [{ dayIndex: w.dayIndex, fromSec: w.fromSec, week: w.week, source: w.source as WeekSource }] : []));
    const byId = new Map([...assets, bed].map((x) => [x.id, x]));
    const of = (k: string) => assets.filter((x) => x.kind === k);
    for (let d = now; d < now + 8; d++) {
      const special = specialOfDay(d, station);
      if (!special && !specialOfDay(d - 1, station)) continue;
      const active = weeksOfDay(changes, d);
      const { slots } = programDay({ dayIndex: d, epochUTCms: station, timeCheck: true, lessons: of("lesson"), stationIds: of("station_id"), phrases: of("phrase"), musicBeds: of("music_bed"), quotes: of("quote"), bed }, active);
      const day = buildDay(slots, byId, bed, weekdayOf(d, station), active, special);
      const aired = day.filter((x) => x.kind === "lesson");
      const wrong = validateDay(day, byId, weekdayOf(d, station), active, special).filter((v) => v.kind !== "back-to-back").length;
      log(`Rehearsal of day ${d} (${special?.label ?? `normal, Week ${active[0]!.week}`}): ${aired.length} lessons air, ${aired.filter((x) => specialOfTitle(x.title)).length} of them special; ${wrong} rule problems; ${day.filter((x) => { const own = specialOfTitle(x.title); return own && own.id !== special?.id; }).length} items of another special`);
    }
    // Every week, day and level of the live Library: does any lesson repeat before the others of its level (§17)?
    const audit = (name: string, slots: Parameters<typeof auditRepeats>[0]) => {
      const r = auditRepeats(slots);
      const closest = Math.min(...r.map((x) => x.closestSec ?? Infinity)) / 3600;
      log(`Repeats, ${name}: ${r.map((x) => `${x.level} ${x.lessons} lessons ${x.airings} airings ${x.early} early`).join(", ")}; closest repeat ${closest.toFixed(1)} h`);
    };
    const plan = (d: number, week: (typeof WEEKS)[number]) =>
      programDay({ dayIndex: d, epochUTCms: station, timeCheck: true, lessons: of("lesson"), stationIds: of("station_id"), phrases: of("phrase"), musicBeds: of("music_bed"), quotes: of("quote"), bed }, [{ fromSec: 0, week }]).slots;
    for (const s of SPECIALS) for (let d = now; d < now + 7; d++) if (specialOfDay(d, station)?.id === s.id) audit(s.label, plan(d, 1));
    for (const w of WEEKS) if (lessons.some((x) => x.week === w)) for (let d = now + 7; d < now + 14; d++) audit(`Week ${w} ${WEEKDAY_SHORT[weekdayOf(d, station)]}`, plan(d, w));
  }
  // Quotes (§24): what each week and level holds, and a normal week of it rehearsed on the live Library.
  if (bed) for (const w of WEEKS) {
    const quotes = assets.filter((x) => x.kind === "quote" && x.week === w && specialOfTitle(x.title) === null);
    const songs = assets.filter((x) => x.kind === "music_bed" && x.week === w && specialOfTitle(x.title) === null);
    if (!quotes.length && !songs.length) continue;
    const reachable = (await Promise.all(quotes.map((q) => fetch(q.url, { method: "HEAD" }).then((r) => r.ok, () => false)))).filter(Boolean).length;
    log(`Quotes, Week ${w}: ${LEVELS.map((l) => `${l} ${quotes.filter((q) => q.level === l).length}`).join(", ")}; ${quotes.filter((q) => q.days === 127).length} every day; ${reachable} of ${quotes.length} files reachable; ${songs.length} old songs still in the Library`);
    for (const l of LEVELS) log(`  ${l}: ${quotes.filter((q) => q.level === l).map((q) => quoteTitle(q.title)).join("; ")}`);
    if (!quotes.length || !lessons.some((x) => x.week === w)) continue;
    let rotation = {};
    const aired = new Map<string, string[]>(LEVELS.map((l) => [l, []]));
    let wrong = 0, emptyHours = 0, oldSongs = 0;
    for (let d = now + 7; d < now + 14; d++) {
      const of = (k: string) => assets.filter((x) => x.kind === k);
      const r = programDay({ dayIndex: d, epochUTCms: station, timeCheck: true, rotation, lessons: of("lesson"), stationIds: of("station_id"), phrases: of("phrase"), musicBeds: of("music_bed"), quotes: of("quote"), bed }, [{ fromSec: 0, week: w }]);
      rotation = r.rotation;
      oldSongs += r.slots.filter((s) => s.kind === "music_bed").length;
      for (let h = 0; h < 24; h++) {
        const mine = r.slots.filter((s) => s.kind === "quote" && s.startSec >= h * 3600 && s.startSec < (h + 1) * 3600);
        if (mine.length === 0) emptyHours++;
        for (const s of mine) {
          const q = quotes.find((x) => x.id === s.assetId);
          if (q?.level !== levelAt(s.startSec)) wrong++;
          aired.get(levelAt(s.startSec))!.push(s.assetId!);
        }
      }
    }
    log(`  7 days rehearsed: ${LEVELS.map((l) => `${l} ${new Set(aired.get(l)).size} quotes ${aired.get(l)!.length} airings`).join(", ")}; ${wrong} at a wrong level or week, ${emptyHours} hours without a quote, ${oldSongs} old songs`);
  }
  // Fillers (§28): the next two weeks in order on the live Library, checked against the day before.
  if (bed) {
    const changes = weeks.flatMap((w) => (isWeek(w.week) ? [{ dayIndex: w.dayIndex, fromSec: w.fromSec, week: w.week, source: w.source as WeekSource }] : []));
    const byId = new Map([...assets, bed].map((x) => [x.id, x]));
    const of = (k: string) => assets.filter((x) => x.kind === k);
    const until = now + 15;
    const known = [...changes, ...missingMondays(changes, until, station, (w) => weekReadiness(w, assets, facts))];
    let rotation = {};
    let before: ReturnType<typeof buildDay> = [];
    for (let d = now; d <= until; d++) {
      const active = weeksOfDay(known, d);
      const special = specialOfDay(d, station);
      const weekday = weekdayOf(d, station);
      const r = programDay({ dayIndex: d, epochUTCms: station, timeCheck: true, rotation, lessons: of("lesson"), stationIds: of("station_id"), phrases: of("phrase"), quotes: of("quote"), bed }, active);
      rotation = r.rotation;
      const day = buildDay(r.slots, byId, bed, weekday, active, special);
      const pool = assets.filter((x) => (special ? specialOfTitle(x.title)?.id === special.id : specialOfTitle(x.title) === null && weekFits(x, active[0]!.week) && dayFits(x, weekday)));
      const f = auditFillers(day, pool, before);
      before = day;
      log(`Fillers, day ${d} (${special?.label ?? `Week ${active[0]!.week} ${weekday}`}): ${f.fillers} fillers, ${f.inSequence} in sequence, ${f.sameKind} same kind twice, ${f.early} repeated early, ${f.sameTime} at yesterday's time, ${f.songs} songs; ${Math.round(f.silentSec / 60)} min of pauses, longest ${Math.round(f.longestPauseSec)} s`);
    }
    const { templateSegments: seg, templates: tpl } = schema;
    const songSlots = await db.select({ name: tpl.name, startSec: seg.startSec, assetId: seg.assetId }).from(seg).innerJoin(tpl, eq(seg.templateId, tpl.id)).where(eq(seg.kind, "music_bed"));
    log(`Songs in stored programmes: ${songSlots.length}`);
    for (const x of songSlots) log(`Song slot: ${x.name} ${new Date(x.startSec * 1000).toISOString().slice(11, 19)} ${x.assetId ? byId.get(x.assetId)?.title : "-"}`);
  }
  // Every quote, song and Week 1 Friday Intermediate lesson, one line each: the log cuts long lines. Two items of the same length to the byte are copies.
  const listed = assets.filter((x) => x.kind === "quote" || x.kind === "music_bed" || (x.kind === "lesson" && x.week === 1 && x.level === "intermediate" && dayFits(x, "fri") && !specialOfTitle(x.title)));
  for (const x of listed) log(`Item: ${x.title} | ${x.kind} | week ${x.week ?? "-"} | days ${x.days} | level ${x.level ?? "-"} | ${x.durationSec} s | ${x.sizeBytes} bytes | ${x.createdAt.toISOString()}`);
  // Files that reached storage but not the Library (an upload that was interrupted). Read only.
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const known = new Set(assets.map((x) => x.url));
    let cursor: string | undefined, files = 0, lost = 0;
    do {
      const page = await list({ token: process.env.BLOB_READ_WRITE_TOKEN, cursor, limit: 1000 });
      cursor = page.hasMore ? page.cursor : undefined;
      files += page.blobs.length;
      for (const b of page.blobs) if (!known.has(b.url)) {
        lost++;
        log(`In storage, not in the Library: ${b.pathname} | ${b.size} bytes | ${b.uploadedAt.toISOString()}`);
      }
    } while (cursor);
    log(`Storage: ${files} files, ${lost} not in the Library`);
  }
  log(`Newest in the Library: ${[...assets].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime()).slice(0, 12).map((x) => `${x.createdAt.toISOString().slice(0, 16)} ${x.kind} w${x.week ?? "-"} ${x.title}`).join("; ")}`);
  for (const w of WEEKS) {
    const mine = lessons.filter((a) => a.week === w);
    const kinds = (["station_id", "phrase", "quote", "music_bed"] as const).map((k) => `${assets.filter((a) => a.kind === k && a.week === w).length} ${k}`).join(", ");
    log(`Week ${w}: ${mine.length} lessons (${mine.filter((a) => has.has(a.id)).length} with a transcript, ${mine.filter((a) => (has.get(a.id) ?? 0) > 0).length} estimated), ${kinds}`);
    // The same rule that decides Monday 00:00 (lib/weeks.ts), on the live Library.
    const r = weekReadiness(w, assets, facts);
    if (mine.length) log(`Week ${w} is ${r.ready ? "READY" : `NOT READY: ${r.blockers.join("; ")}`}`);
    if (mine.length) for (const d of WEEKDAYS) log(`  ${WEEKDAY_SHORT[d]} minutes: ${LEVELS.map((l) => `${l} ${totalMinutes(r.cells.find((c) => c.weekday === d && c.level === l)!.haveSec)}`).join(", ")}`);
    if (mine.length) for (const d of WEEKDAYS) log(`  ${WEEKDAY_SHORT[d]}: ${LEVELS.map((l) => `${l} ${mine.filter((a) => a.level === l && dayFits(a, d)).length}`).join(", ")}`);
  }
  // Lessons that still need a transcript, by title and length, so their scripts can be prepared for exactly these files.
  for (const w of WEEKS) for (const d of WEEKDAYS) for (const l of LEVELS) {
    const waiting = lessons.filter((a) => a.week === w && a.level === l && dayFits(a, d) && !has.has(a.id));
    if (waiting.length) log(`Week ${w} ${WEEKDAY_SHORT[d]} ${l} without a transcript: ${waiting.map((a) => `${a.title} (${a.durationSec} s)`).join("; ")}`);
  }
  const parked = lessons.filter((a) => a.week === null);
  log(`No week (kept, never airs): ${parked.length} lessons`);
  const misfiled = lessons.filter((a) => a.week !== null && LEVELS.some((l) => a.level !== l && a.title.toLowerCase().startsWith(`${l}-`)));
  log(`Lessons in a week whose title names another level: ${misfiled.length}${misfiled.length ? ` (${misfiled.map((a) => a.title).join(", ")})` : ""}`);
  log(`Auto-program every day (needed for the Monday change): ${(settings[0]?.on ?? true) ? "ON" : "OFF"}`);
  log(`Active week records: ${weeks.map((w) => `day ${w.dayIndex}+${w.fromSec}s → week ${w.week} (${w.source})`).join("; ")}`);
  await flushUsage(db);
}

main().catch((error: unknown) => {
  console.error("[transcripts]", error instanceof Error ? error.message : error);
  process.exit(1);
});
