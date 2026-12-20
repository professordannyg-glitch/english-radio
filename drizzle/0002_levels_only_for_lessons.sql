-- Owner rule (19 Dec 2026): only lessons have a level. Station IDs, Phrases of the Hour and beds air in every hour.
UPDATE "assets" SET "level" = NULL WHERE "kind" <> 'lesson';
