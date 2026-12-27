-- Additive migration for the Dec 26, 2026 YRG Marathon. Apply after db/schema.sql.
-- All per-event data is separate from the ongoing regular poll.
CREATE TABLE IF NOT EXISTS yrg26_clock (
 singleton INTEGER PRIMARY KEY CHECK (singleton=1),
 ready_ms INTEGER,
 admitted_ms INTEGER NOT NULL DEFAULT 0
);
-- split
INSERT OR IGNORE INTO yrg26_clock(singleton) VALUES(1);
-- split
CREATE TABLE IF NOT EXISTS yrg26_games (
 key TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, art TEXT NOT NULL,
 steam_id INTEGER UNIQUE, added INTEGER NOT NULL,
 author TEXT NOT NULL REFERENCES twitch_profiles(id)
);
-- split
CREATE INDEX IF NOT EXISTS yrg26_author_time ON yrg26_games(author,added);
-- split
CREATE TABLE IF NOT EXISTS yrg26_votes (
 battle INTEGER NOT NULL CHECK (battle BETWEEN 0 AND 15),
 voter TEXT NOT NULL REFERENCES twitch_profiles(id),
 game TEXT NOT NULL REFERENCES yrg26_games(key),
 at INTEGER NOT NULL, PRIMARY KEY(battle,voter)
);
-- split
CREATE INDEX IF NOT EXISTS yrg26_vote_game ON yrg26_votes(game,battle,at);
-- split
CREATE TRIGGER IF NOT EXISTS yrg26_on_game AFTER INSERT ON yrg26_games
BEGIN
 UPDATE yrg26_clock SET ready_ms=NEW.added
  WHERE singleton=1 AND ready_ms IS NULL AND (SELECT COUNT(*) FROM yrg26_games)>=16;
 UPDATE poll_revision SET revision=lower(hex(randomblob(16))) WHERE singleton=1;
END;
-- split
CREATE TRIGGER IF NOT EXISTS yrg26_on_art AFTER UPDATE ON yrg26_games
BEGIN UPDATE poll_revision SET revision=lower(hex(randomblob(16))) WHERE singleton=1; END;
-- split
CREATE TRIGGER IF NOT EXISTS yrg26_on_cast AFTER INSERT ON yrg26_votes
BEGIN UPDATE poll_revision SET revision=lower(hex(randomblob(16))) WHERE singleton=1; END;
-- split
CREATE TRIGGER IF NOT EXISTS yrg26_on_undo AFTER DELETE ON yrg26_votes
BEGIN UPDATE poll_revision SET revision=lower(hex(randomblob(16))) WHERE singleton=1; END;
-- split
-- Scheduling is separate from creating the event tables. No default start.
CREATE TABLE IF NOT EXISTS yrg26_schedule (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 opens_ms INTEGER NOT NULL CHECK(
  typeof(opens_ms)='integer' AND opens_ms%60000=0
  AND opens_ms>=1798261200000 AND opens_ms<1798344000000
 )
);
