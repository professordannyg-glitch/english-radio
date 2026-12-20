-- One-time fix (20 Dec 2026): 0007 dropped only the last two stored auto days, but more future days were stored, so
-- today (station day 353, Sunday 20 Dec 2026) kept its pre-split slots and lessons not booked for Sunday aired the
-- bed. Drop today and every later stored day; they re-program with the weekday pools on the next request.
DELETE FROM "templates" WHERE "id" IN (SELECT "template_id" FROM "station_days" WHERE "day_index" >= 353);
