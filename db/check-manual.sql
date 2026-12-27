-- Read only. Compare to the previous counts before and after handoff.
SELECT (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN
 ('yrg_manual_record','yrg_manual_fence','yrg26_on_game','yrg26_on_art','yrg26_on_cast','yrg26_on_undo')) AS required_triggers,
 (SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('yrg_manual','yrg_manual_audit')) AS manual_tables,
 (SELECT count(*) FROM games) AS regular_games,
 (SELECT count(*) FROM twitch_votes) AS regular_votes,
 (SELECT count(*) FROM yrg26_games) AS event_games,
 (SELECT count(*) FROM yrg26_votes WHERE battle=0) AS qualifying_votes,
 (SELECT count(*) FROM yrg26_votes WHERE battle>0) AS battle_votes,
 (SELECT max(battle) FROM yrg26_votes) AS latest_voted_ballot,
 datetime('now') AS database_utc,
 datetime(s.opens_ms/1000,'unixepoch') AS legacy_open_utc,
 datetime(s.opens_ms/1000+3600,'unixepoch') AS legacy_hour_end_utc,
 datetime(c.ready_ms/1000,'unixepoch') AS qualified_utc,
 datetime(m.captured_ms/1000,'unixepoch') AS captured_utc,m.version AS control_version
FROM yrg26_clock c LEFT JOIN yrg26_schedule s ON s.singleton=c.singleton
LEFT JOIN yrg_manual m ON m.singleton=c.singleton WHERE c.singleton=1;
