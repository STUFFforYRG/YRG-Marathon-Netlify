-- Read only. Check the existing YRG application and record its vote count.
SELECT (SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN
 ('games','twitch_profiles','twitch_votes','auth_attempts','auth_sessions','poll_revision')) AS base_tables,
 (SELECT count(*) FROM poll_revision WHERE singleton=1) AS revision_rows,
 (SELECT count(*) FROM games) AS regular_games,
 (SELECT count(*) FROM twitch_votes) AS regular_votes,
 strftime('%Y-%m-%d %H:%M:%S','now','-5 hours') AS database_et;
