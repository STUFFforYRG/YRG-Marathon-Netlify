-- Run this ONE statement only when the updated site shows "Waiting for a start time".
-- Replace the quoted placeholder with a FUTURE Eastern time on Dec 26, 2026 in 24-hour format.
-- The latest possible start is 22:59. A second run cannot change a saved start.
WITH input(et) AS (VALUES ('HH:MM')),
candidate(ms) AS (
 SELECT 1798261200000 + (CAST(substr(et,1,2) AS INTEGER)*60
                         + CAST(substr(et,4,2) AS INTEGER))*60000
 FROM input
 WHERE length(et)=5 AND et GLOB '[0-2][0-9]:[0-5][0-9]' AND et<'23:00'
)
INSERT INTO yrg26_schedule(singleton,opens_ms)
SELECT 1,ms FROM candidate
WHERE ms > CAST(round(COALESCE(unixepoch('subsec'),unixepoch())*1000) AS INTEGER)
 AND (SELECT count(*) FROM sqlite_master WHERE
   (type='table' AND name IN ('yrg26_clock','yrg26_games','yrg26_votes','yrg26_schedule'))
   OR (type='index' AND name IN ('yrg26_author_time','yrg26_vote_game'))
   OR (type='trigger' AND name IN ('yrg26_on_game','yrg26_on_art','yrg26_on_cast','yrg26_on_undo')))=10
 AND EXISTS (SELECT 1 FROM poll_revision WHERE singleton=1)
 AND NOT EXISTS (SELECT 1 FROM yrg26_schedule)
 AND NOT EXISTS (SELECT 1 FROM yrg26_games)
 AND NOT EXISTS (SELECT 1 FROM yrg26_votes)
 AND EXISTS (SELECT 1 FROM yrg26_clock WHERE singleton=1 AND ready_ms IS NULL)
ON CONFLICT(singleton) DO NOTHING;
