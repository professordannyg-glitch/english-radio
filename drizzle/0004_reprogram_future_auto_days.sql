-- One-time fix (19 Dec 2026): a future auto day was programmed before the day before it was stored, so it started
-- fresh rotation cycles. Drop every auto day after the earliest one; they re-program in order on the next request.
DELETE FROM "templates" WHERE "id" IN (SELECT "template_id" FROM "station_days" WHERE "day_index" > (SELECT MIN("day_index") FROM "station_days"));
