-- One-time (20 Dec 2026): the 12-hour cycle (CLAUDE.md §17) replaces the cross-day lesson rotation. Drop the stored
-- auto days from tomorrow (station day 354, Monday 21 Dec 2026) on; they re-program with the new rule on the next
-- request. Today finishes as programmed.
DELETE FROM "templates" WHERE "id" IN (SELECT "template_id" FROM "station_days" WHERE "day_index" >= 354);
