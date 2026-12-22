CREATE TABLE "station_weeks" (
	"day_index" integer NOT NULL,
	"from_sec" integer DEFAULT 0 NOT NULL,
	"week" integer NOT NULL,
	"source" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "station_weeks_day_index_from_sec_pk" PRIMARY KEY("day_index","from_sec")
);
--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "week" integer;--> statement-breakpoint
ALTER TABLE "lesson_transcripts" ADD COLUMN "sync_proven_version" text;--> statement-breakpoint
ALTER TABLE "lesson_transcripts" ADD COLUMN "sync_proof" text;--> statement-breakpoint
CREATE INDEX "assets_week_idx" ON "assets" USING btree ("week");--> statement-breakpoint
-- The Week 1 move (owner plan, 22 Dec 2026; CLAUDE.md §19). Nothing is deleted and no audio, day or level changes.
-- Lessons that have a transcript are the 420 lessons of Week 1. Every other lesson (older ones, second copies) stays
-- in the Library as "No week" and never airs until the owner gives it a week.
UPDATE "assets" SET "week" = 1 WHERE "kind" = 'lesson' AND "id" IN (SELECT "asset_id" FROM "lesson_transcripts");--> statement-breakpoint
UPDATE "assets" SET "week" = 1 WHERE "kind" IN ('station_id', 'phrase', 'music_bed') AND NOT "is_station_bed";--> statement-breakpoint
-- The owner confirmed Week 1's sync in live playback (21 Dec 2026).
UPDATE "lesson_transcripts" SET "sync_proven_version" = "version", "sync_proof" = 'owner' WHERE "estimated_lines" = 0;--> statement-breakpoint
-- Station day 354 = Monday 21 Dec 2026: the week on air now is Week 1.
INSERT INTO "station_weeks" ("day_index", "from_sec", "week", "source") VALUES (354, 0, 1, 'start') ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Days after today re-program with the week rule; today finishes as programmed.
DELETE FROM "templates" WHERE "id" IN (SELECT "template_id" FROM "station_days" WHERE "day_index" > 354 + ((now() AT TIME ZONE 'America/Sao_Paulo')::date - DATE '2026-12-21'));
