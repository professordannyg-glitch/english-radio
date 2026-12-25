// Drizzle schema. Imported by Next code and by scripts run with plain Node, so no "@/..." imports here.
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Turso (SQLite) since 25 Dec 2026 (CLAUDE.md §26). Ids and times are made here, because SQLite has no uuid or timestamp type.
const id = (name = "id") => text(name).$defaultFn(() => crypto.randomUUID());
const time = (name: string) => integer(name, { mode: "timestamp_ms" });
const now = (name: string) => time(name).notNull().$defaultFn(() => new Date());
const flag = (name: string) => integer(name, { mode: "boolean" });

// lesson = teaching audio · station_id = jingle/sting · phrase = Phrase of the Hour · promo = legacy (old "ad" rows; never aired)
// time = the live time announcement (§20; only in template_segments, never an uploaded asset)
// quote = Quote of the Hour, with a level (§24) · music_bed = the choir's Christmas songs (§22; it was "Music bed" until 24 Dec 2026) · bed = the silent station bed
const ASSET_KINDS = ["lesson", "station_id", "phrase", "promo", "music_bed", "bed", "time", "quote"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

const ASSET_LEVELS = ["beginner", "elementary", "intermediate", "advanced"] as const;
export type AssetLevel = (typeof ASSET_LEVELS)[number];

const PAYMENT_METHODS = ["paypal", "pix"] as const;
const REQUEST_STATUSES = ["pending_payment", "paid", "sent"] as const;

export const users = sqliteTable("users", {
  id: id().primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: now("created_at"),
});

export const assets = sqliteTable(
  "assets",
  {
    id: id().primaryKey(),
    kind: text("kind", { enum: ASSET_KINDS }).notNull(),
    /** Learning level; null = any level (station IDs, beds, untagged lessons). */
    level: text("level", { enum: ASSET_LEVELS }),
    /** Weekdays it airs: bitmask Monday = 1 … Sunday = 64; 127 = every day (the default). CLAUDE.md §16. */
    days: integer("days").notNull().default(127),
    /** The week (1–4) it belongs to; null = No week: kept, never airs (the station bed has none and always may). CLAUDE.md §19. */
    week: integer("week"),
    title: text("title").notNull(),
    artist: text("artist"),
    durationSec: real("duration_sec").notNull(),
    /** Rotation weight, 0–2. Low weight = deprioritised by auto-programming. */
    weight: real("weight").notNull().default(1),
    blobUrl: text("blob_url").notNull(),
    blobPathname: text("blob_pathname").notNull().unique(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    /** The silent station bed used to heal gaps. Exactly one asset should have this set. */
    isStationBed: flag("is_station_bed").notNull().default(false),
    /** 'rebuilt' = made again from the file in storage while the old database was closed; null = uploaded or edited by the
     * owner. The old database's own details replace only 'rebuilt' ones (CLAUDE.md §26). */
    origin: text("origin", { enum: ["rebuilt"] }),
    createdAt: now("created_at"),
  },
  (t) => [index("assets_kind_idx").on(t.kind), index("assets_level_idx").on(t.level), index("assets_artist_idx").on(t.artist), index("assets_week_idx").on(t.week)],
);

export const templates = sqliteTable("templates", {
  id: id().primaryKey(),
  name: text("name").notNull(),
  /** The template that airs on days without an override. */
  isDefault: flag("is_default").notNull().default(false),
  /** Hidden templates that only back a today-only override. */
  isOverride: flag("is_override").notNull().default(false),
  createdAt: now("created_at"),
  updatedAt: now("updated_at"),
});

export const templateSegments = sqliteTable(
  "template_segments",
  {
    id: id().primaryKey(),
    templateId: text("template_id")
      .notNull()
      .references(() => templates.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    kind: text("kind", { enum: ASSET_KINDS }).notNull(),
    /** Null when the asset was deleted: the scheduler heals the slot with the station bed. */
    assetId: text("asset_id").references(() => assets.id, { onDelete: "set null" }),
    startSec: real("start_sec").notNull(),
    durationSec: real("duration_sec").notNull(),
  },
  (t) => [uniqueIndex("template_segments_template_position_idx").on(t.templateId, t.position)],
);

export const dayOverrides = sqliteTable("day_overrides", {
  id: id().primaryKey(),
  /** Station day number (see the scheduler's dayIndex). */
  dayIndex: integer("day_index").notNull().unique(),
  templateId: text("template_id")
    .notNull()
    .references(() => templates.id, { onDelete: "cascade" }),
  createdAt: now("created_at"),
});

/** One auto-programmed day (shuffle-bag rotation, CLAUDE.md §14): its slots live in a hidden template, and
 * `rotation` is the rotation state at the END of the day, which starts the next day. */
export const stationDays = sqliteTable("station_days", {
  dayIndex: integer("day_index").primaryKey(),
  templateId: text("template_id")
    .notNull()
    .references(() => templates.id, { onDelete: "cascade" }),
  rotation: text("rotation", { mode: "json" }).notNull(),
  createdAt: now("created_at"),
  updatedAt: now("updated_at"),
});

/** When the active week changed (CLAUDE.md §19): from this station day and second on, `week` airs until the next row. */
export const stationWeeks = sqliteTable(
  "station_weeks",
  {
    dayIndex: integer("day_index").notNull(),
    fromSec: integer("from_sec").notNull().default(0),
    week: integer("week").notNull(),
    /** start | auto | held | manual (WeekSource in lib/weeks.ts). */
    source: text("source").notNull(),
    reason: text("reason"),
    createdAt: now("created_at"),
  },
  (t) => [primaryKey({ columns: [t.dayIndex, t.fromSec] })],
);

/** Single-row station settings (id = 1). */
export const stationSettings = sqliteTable("station_settings", {
  id: integer("id").primaryKey().default(1),
  /** true: every day is auto-programmed with continuing rotation; false: the default template repeats daily. */
  autoDaily: flag("auto_daily").notNull().default(true),
});

/** "Request a Script" (CLAUDE.md §15). Listener name/email are personal data: shown only in the Studio. */
export const scriptRequests = sqliteTable(
  "script_requests",
  {
    id: id().primaryKey(),
    /** Short code the listener writes on the payment, e.g. "SR-7KQ2M". */
    reference: text("reference").notNull().unique(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    /** The lesson; null if it was later deleted (the title snapshot below remains). */
    lessonId: text("lesson_id").references(() => assets.id, { onDelete: "set null" }),
    lessonTitle: text("lesson_title").notNull(),
    lessonLevel: text("lesson_level", { enum: ASSET_LEVELS }),
    paymentMethod: text("payment_method", { enum: PAYMENT_METHODS }).notNull(),
    priceUsd: real("price_usd").notNull(),
    status: text("status", { enum: REQUEST_STATUSES }).notNull().default("pending_payment"),
    createdAt: now("created_at"),
    paidAt: time("paid_at"),
    sentAt: time("sent_at"),
  },
  (t) => [index("script_requests_created_at_idx").on(t.createdAt), index("script_requests_email_idx").on(t.email)],
);

/** One timed transcript line (mirrors TranscriptLine in lib/transcript.ts; kept here so plain-Node scripts can import the schema). */
export interface StoredTranscriptLine {
  startSec: number;
  endSec: number;
  speaker: string | null;
  en: string;
  pt: string | null;
}

/** A line to check by ear: its number (from 0) and why. */
export interface StoredDoubt {
  line: number;
  why: string;
  /** Other moments (seconds) a voice starts nearby. */
  options: number[];
}

/** A lesson's script with timed lines for the live transcript (CLAUDE.md §18). Deleted with its asset. */
export const lessonTranscripts = sqliteTable("lesson_transcripts", {
  assetId: text("asset_id")
    .primaryKey()
    .references(() => assets.id, { onDelete: "cascade" }),
  /** Timed lines as aired (exact times where the script had them, estimates elsewhere). */
  lines: text("lines", { mode: "json" }).$type<StoredTranscriptLine[]>().notNull(),
  /** The text the owner pasted, kept so the Studio editor shows it again. */
  source: text("source").notNull(),
  /** md5 of `source` (scriptHash in lib/script-hash.ts), so a deploy compares scripts without reading them. */
  sourceHash: text("source_hash").notNull(),
  /** 'import' = saved from data/transcripts and never touched by the owner; null = the owner's own work (§26). */
  origin: text("origin", { enum: ["import"] }),
  /** Hash of `lines`; the player's cache key. */
  version: text("version").notNull(),
  hasPortuguese: flag("has_portuguese").notNull().default(false),
  /** How many lines got estimated times (no timestamp in the script). */
  estimatedLines: integer("estimated_lines").notNull().default(0),
  /** The version whose sync is proven (§19); any other version is not. */
  syncProvenVersion: text("sync_proven_version"),
  /** How: "audio" = checked line by line on exactly this audio file; "owner" = confirmed by the owner's ear. */
  syncProof: text("sync_proof"),
  /** Lines the Studio's automatic timing was unsure about (§21): the owner listens to them before approving the sync. */
  doubts: text("doubts", { mode: "json" }).$type<StoredDoubt[]>().notNull().default([]),
  updatedAt: now("updated_at"),
});

export const listenHeartbeats = sqliteTable(
  "listen_heartbeats",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    listenerId: text("listener_id").notNull(),
    dayIndex: integer("day_index").notNull(),
    secondsOfDay: real("seconds_of_day").notNull(),
    createdAt: now("created_at"),
  },
  (t) => [index("listen_heartbeats_created_at_idx").on(t.createdAt)],
);

/** Rows read and written per month, as Turso counts them (CLAUDE.md §26). */
export const dbUsage = sqliteTable("db_usage", {
  month: text("month").primaryKey(),
  rowsRead: integer("rows_read").notNull().default(0),
  rowsWritten: integer("rows_written").notNull().default(0),
});

/** The full copy of the old Neon database, compressed, exactly as it answered (CLAUDE.md §26). Never edited. */
export const oldDatabaseCopy = sqliteTable(
  "old_database_copy",
  {
    tableName: text("table_name").notNull(),
    part: integer("part").notNull(),
    rowCount: integer("row_count").notNull(),
    /** gzip of the rows as JSON, base64. */
    data: text("data").notNull(),
    copiedAt: now("copied_at"),
  },
  (t) => [primaryKey({ columns: [t.tableName, t.part] })],
);

/** Steps of the move that are finished, with their counts. */
export const migrationLog = sqliteTable("migration_log", {
  step: text("step").primaryKey(),
  report: text("report", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  doneAt: now("done_at"),
});

export type User = typeof users.$inferSelect;
export type Asset = typeof assets.$inferSelect;
export type Template = typeof templates.$inferSelect;
export type TemplateSegment = typeof templateSegments.$inferSelect;
export type DayOverride = typeof dayOverrides.$inferSelect;
export type StationWeek = typeof stationWeeks.$inferSelect;
export type StationDay = typeof stationDays.$inferSelect;
export type ScriptRequest = typeof scriptRequests.$inferSelect;
export type LessonTranscript = typeof lessonTranscripts.$inferSelect;
