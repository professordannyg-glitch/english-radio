CREATE TYPE "public"."asset_level" AS ENUM('beginner', 'elementary', 'intermediate', 'advanced');--> statement-breakpoint
ALTER TABLE "assets" ALTER COLUMN "kind" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "template_segments" ALTER COLUMN "kind" SET DATA TYPE text;--> statement-breakpoint
-- Map the old music-radio kinds to the learning-radio kinds before re-typing the columns.
UPDATE "assets" SET "kind" = CASE "kind" WHEN 'music' THEN 'lesson' WHEN 'news' THEN 'lesson' WHEN 'talk' THEN 'lesson' WHEN 'jingle' THEN 'station_id' WHEN 'ad' THEN 'promo' ELSE "kind" END;--> statement-breakpoint
UPDATE "template_segments" SET "kind" = CASE "kind" WHEN 'music' THEN 'lesson' WHEN 'news' THEN 'lesson' WHEN 'talk' THEN 'lesson' WHEN 'jingle' THEN 'station_id' WHEN 'ad' THEN 'promo' ELSE "kind" END;--> statement-breakpoint
DROP TYPE "public"."asset_kind";--> statement-breakpoint
CREATE TYPE "public"."asset_kind" AS ENUM('lesson', 'station_id', 'phrase', 'promo', 'music_bed', 'bed');--> statement-breakpoint
ALTER TABLE "assets" ALTER COLUMN "kind" SET DATA TYPE "public"."asset_kind" USING "kind"::"public"."asset_kind";--> statement-breakpoint
ALTER TABLE "template_segments" ALTER COLUMN "kind" SET DATA TYPE "public"."asset_kind" USING "kind"::"public"."asset_kind";--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "level" "asset_level";--> statement-breakpoint
CREATE INDEX "assets_level_idx" ON "assets" USING btree ("level");