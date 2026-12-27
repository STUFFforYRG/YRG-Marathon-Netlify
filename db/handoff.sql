-- ONE statement. Only run at cutover. The original facts are captured
-- exactly once under the same write lock as both old and new ballots.
INSERT INTO yrg_manual(singleton,captured_ms,prior_opens,prior_ready)
SELECT 1,CAST(round(COALESCE(unixepoch('subsec'),unixepoch())*1000) AS INTEGER),
 s.opens_ms,c.ready_ms
FROM yrg26_clock c LEFT JOIN yrg26_schedule s ON s.singleton=c.singleton
WHERE c.singleton=1 AND NOT EXISTS(SELECT 1 FROM yrg_manual)
 AND EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='yrg_manual_audit')
 AND EXISTS(SELECT 1 FROM poll_revision WHERE singleton=1)
 AND (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN
  ('yrg_manual_record','yrg_manual_fence','yrg26_on_game','yrg26_on_art','yrg26_on_cast','yrg26_on_undo'))=6
 AND (s.opens_ms IS NOT NULL OR (c.ready_ms IS NULL AND NOT EXISTS (SELECT 1 FROM yrg26_games)
   AND NOT EXISTS (SELECT 1 FROM yrg26_votes)))
 AND ((c.ready_ms IS NULL AND (SELECT count(DISTINCT game) FROM yrg26_votes WHERE battle=0)<16)
   OR (c.ready_ms IS NOT NULL AND (SELECT count(*) FROM yrg26_games)>=16))
ON CONFLICT(singleton) DO NOTHING;
