ALTER TYPE "public"."asset_kind" ADD VALUE 'quote';--> statement-breakpoint
-- Quote of the Hour (CLAUDE.md §24): files uploaded as Music bed and named "Quote-<Level>-…" become quotes of that level,
-- every day. Nothing is deleted; each statement runs on its own, so the new kind can be used at once.
UPDATE "assets" SET "kind" = 'quote', "level" = substring("blob_pathname" from '/quote-(beginner|elementary|intermediate|advanced)-')::"asset_level", "days" = 127
WHERE "kind" = 'music_bed' AND NOT "is_station_bed" AND "blob_pathname" ~ '/quote-(beginner|elementary|intermediate|advanced)-';
