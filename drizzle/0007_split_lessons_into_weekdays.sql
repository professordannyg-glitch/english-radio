-- One-time owner request (20 Dec 2026, CLAUDE.md §16): book every "Every day" lesson onto weekdays, overlapping.
-- Within each level, lessons in title order go to 7 groups (g = position % 7). Group g airs on weekdays
-- g, g+2, g+4, g+6 (mod 7; Monday = 0, mask bit 0). So every weekday holds 4 of the 7 groups (about 57% of the
-- level), each lesson airs 4 days a week, and two days in a row share only one group: each day sounds different.
UPDATE "assets" SET "days" = CASE s."g"
    WHEN 0 THEN 85   -- Mon Wed Fri Sun
    WHEN 1 THEN 43   -- Mon Tue Thu Sat
    WHEN 2 THEN 86   -- Tue Wed Fri Sun
    WHEN 3 THEN 45   -- Mon Wed Thu Sat
    WHEN 4 THEN 90   -- Tue Thu Fri Sun
    WHEN 5 THEN 53   -- Mon Wed Fri Sat
    ELSE 106         -- Tue Thu Sat Sun
  END
FROM (
  SELECT "id", (ROW_NUMBER() OVER (PARTITION BY "level" ORDER BY "title", "id") - 1) % 7 AS "g"
  FROM "assets"
  WHERE "kind" = 'lesson' AND "level" IS NOT NULL AND "days" = 127
) s
WHERE "assets"."id" = s."id";
--> statement-breakpoint
-- Meant to drop today's and later stored auto days (see 0008: it guessed wrong when more future days were stored) so they re-program with the
-- weekday pools on the next request (the rotation continues from the last kept day). Past days are never rewritten.
DELETE FROM "templates" WHERE "id" IN (
  SELECT "template_id" FROM "station_days" WHERE "day_index" >= (SELECT MAX("day_index") - 1 FROM "station_days")
);
