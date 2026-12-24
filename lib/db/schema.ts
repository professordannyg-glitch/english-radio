// Drizzle schema. Imported by Next code and by scripts run with plain Node, so no "@/..." imports here.
import {
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// lesson = teaching audio · station_id = jingle/sting · phrase = Phrase of the Hour · promo = legacy (old "ad" rows; never aired)
// time = the live time announcement (§20; only in template_segments, never an uploaded asset)
// quote = Quote of the Hour, with a level (§24) · music_bed = the choir's Christmas songs (§22; it was "Music bed" until 24 Dec 2026) · bed = the silent station bed
export const assetKind = pgEnum("asset_kind", ["lesson", "station_id", "phrase", "promo", "music_bed", "bed", "time", "quote"]);
export type AssetKind = (typeof assetKind.enumValues)[number];

export const assetLevel = pgEnum("asset_level", ["beginner", "elementary", "intermediate", "advanced"]);
export type AssetLevel = (typeof assetLevel.enumValues)[number];

export const paymentMethod = pgEnum("payment_method", ["paypal", "pix"]);
export const scriptRequestStatus = pgEnum("script_request_status", ["pending_payment", "paid", "sent"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const assets = pgTable(
  "assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: assetKind("kind").notNull(),
    /** Learning level; null = any level (station IDs, beds, untagged lessons). */
    level: assetLevel("level"),
    /** Weekdays it airs: bitmask Monday = 1 … Sunday = 64; 127 = every day (the default). CLAUDE.md §16. */
    days: integer("days").notNull().default(127),
    /** The week (1–4) it belongs to; null = No week: kept, never airs (the station bed has none and always may). CLAUDE.md §19. */
    week: integer("week"),
    title: text("title").notNull(),
    artist: text("artist"),
    durationSec: doublePrecision("duration_sec").notNull(),
    /** Rotation weight, 0–2. Low weight = deprioritised by auto-programming. */
    weight: doublePrecision("weight").notNull().default(1),
    blobUrl: text("blob_url").notNull(),
    blobPathname: text("blob_pathname").notNull().unique(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    /** The silent station bed used to heal gaps. Exactly one asset should have this set. */
    isStationBed: boolean("is_station_bed").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("assets_kind_idx").on(t.kind), index("assets_level_idx").on(t.level), index("assets_artist_idx").on(t.artist), index("assets_week_idx").on(t.week)],
);

export const templates = pgTable("templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** The template that airs on days without an override. */
  isDefault: boolean("is_default").notNull().default(false),
  /** Hidden templates that only back a today-only override. */
  isOverride: boolean("is_override").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const templateSegments = pgTable(
  "template_segments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => templates.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    kind: assetKind("kind").notNull(),
    /** Null when the asset was deleted: the scheduler heals the slot with the station bed. */
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
    startSec: doublePrecision("start_sec").notNull(),
    durationSec: doublePrecision("duration_sec").notNull(),
  },
  (t) => [uniqueIndex("template_segments_template_position_idx").on(t.templateId, t.position)],
);

export const dayOverrides = pgTable("day_overrides", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Station day number (see the scheduler's dayIndex). */
  dayIndex: integer("day_index").notNull().unique(),
  templateId: uuid("template_id")
    .notNull()
    .references(() => templates.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One auto-programmed day (shuffle-bag rotation, CLAUDE.md §14): its slots live in a hidden template, and
 * `rotation` is the rotation state at the END of the day, which starts the next day. */
export const stationDays = pgTable("station_days", {
  dayIndex: integer("day_index").primaryKey(),
  templateId: uuid("template_id")
    .notNull()
    .references(() => templates.id, { onDelete: "cascade" }),
  rotation: jsonb("rotation").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** When the active week changed (CLAUDE.md §19): from this station day and second on, `week` airs until the next row. */
export const stationWeeks = pgTable(
  "station_weeks",
  {
    dayIndex: integer("day_index").notNull(),
    fromSec: integer("from_sec").notNull().default(0),
    week: integer("week").notNull(),
    /** start | auto | held | manual (WeekSource in lib/weeks.ts). */
    source: text("source").notNull(),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.dayIndex, t.fromSec] })],
);

/** Single-row station settings (id = 1). */
export const stationSettings = pgTable("station_settings", {
  id: integer("id").primaryKey().default(1),
  /** true: every day is auto-programmed with continuing rotation; false: the default template repeats daily. */
  autoDaily: boolean("auto_daily").notNull().default(true),
});

/** "Request a Script" (CLAUDE.md §15). Listener name/email are personal data: shown only in the Studio. */
export const scriptRequests = pgTable(
  "script_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Short code the listener writes on the payment, e.g. "SR-7KQ2M". */
    reference: text("reference").notNull().unique(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    /** The lesson; null if it was later deleted (the title snapshot below remains). */
    lessonId: uuid("lesson_id").references(() => assets.id, { onDelete: "set null" }),
    lessonTitle: text("lesson_title").notNull(),
    lessonLevel: assetLevel("lesson_level"),
    paymentMethod: paymentMethod("payment_method").notNull(),
    priceUsd: doublePrecision("price_usd").notNull(),
    status: scriptRequestStatus("status").notNull().default("pending_payment"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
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
export const lessonTranscripts = pgTable("lesson_transcripts", {
  assetId: uuid("asset_id")
    .primaryKey()
    .references(() => assets.id, { onDelete: "cascade" }),
  /** Timed lines as aired (exact times where the script had them, estimates elsewhere). */
  lines: jsonb("lines").$type<StoredTranscriptLine[]>().notNull(),
  /** The text the owner pasted, kept so the Studio editor shows it again. */
  source: text("source").notNull(),
  /** Hash of `lines`; the player's cache key. */
  version: text("version").notNull(),
  hasPortuguese: boolean("has_portuguese").notNull().default(false),
  /** How many lines got estimated times (no timestamp in the script). */
  estimatedLines: integer("estimated_lines").notNull().default(0),
  /** The version whose sync is proven (§19); any other version is not. */
  syncProvenVersion: text("sync_proven_version"),
  /** How: "audio" = checked line by line on exactly this audio file; "owner" = confirmed by the owner's ear. */
  syncProof: text("sync_proof"),
  /** Lines the Studio's automatic timing was unsure about (§21): the owner listens to them before approving the sync. */
  doubts: jsonb("doubts").$type<StoredDoubt[]>().notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const listenHeartbeats = pgTable(
  "listen_heartbeats",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    listenerId: text("listener_id").notNull(),
    dayIndex: integer("day_index").notNull(),
    secondsOfDay: doublePrecision("seconds_of_day").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("listen_heartbeats_created_at_idx").on(t.createdAt)],
);

export type User = typeof users.$inferSelect;
export type Asset = typeof assets.$inferSelect;
export type Template = typeof templates.$inferSelect;
export type TemplateSegment = typeof templateSegments.$inferSelect;
export type DayOverride = typeof dayOverrides.$inferSelect;
export type StationWeek = typeof stationWeeks.$inferSelect;
export type StationDay = typeof stationDays.$inferSelect;
export type ScriptRequest = typeof scriptRequests.$inferSelect;
export type LessonTranscript = typeof lessonTranscripts.$inferSelect;
