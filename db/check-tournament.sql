-- Read only. Eastern on Dec 26, 2026 is UTC minus five hours.
SELECT (SELECT count(*) FROM sqlite_master WHERE
   (type='table' AND name IN ('yrg26_clock','yrg26_games','yrg26_votes','yrg26_schedule'))
   OR (type='index' AND name IN ('yrg26_author_time','yrg26_vote_game'))
   OR (type='trigger' AND name IN ('yrg26_on_game','yrg26_on_art','yrg26_on_cast','yrg26_on_undo'))) AS event_objects,
 (SELECT count(*) FROM yrg26_clock WHERE singleton=1) AS clock_rows,
 (SELECT count(*) FROM yrg26_games) AS event_games,
 (SELECT count(*) FROM yrg26_votes) AS event_votes,
 (SELECT count(*) FROM twitch_votes) AS regular_votes,
 strftime('%Y-%m-%d %H:%M:%S','now','-5 hours') AS database_et,
 COALESCE(strftime('%Y-%m-%d %H:%M',s.opens_ms/1000,'unixepoch','-5 hours'),'UNSET') AS opens_et,
 COALESCE(strftime('%H:%M',s.opens_ms/1000+3600,'unixepoch','-5 hours'),'UNSET') AS first_hour_ends_et,
 CASE WHEN s.opens_ms IS NULL AND (c.ready_ms IS NOT NULL OR EXISTS (SELECT 1 FROM yrg26_games)
                                      OR EXISTS (SELECT 1 FROM yrg26_votes)) THEN 'STOP: existing event'
      WHEN s.opens_ms IS NULL THEN 'UNSET'
      WHEN c.ready_ms IS NULL THEN 'Waiting for 16'
      ELSE strftime('%H:%M:%S',max(c.ready_ms,s.opens_ms+3600000)/1000,'unixepoch','-5 hours') END AS bracket_et
FROM yrg26_clock c LEFT JOIN yrg26_schedule s ON s.singleton=c.singleton
WHERE c.singleton=1;
