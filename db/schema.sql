-- Dedicated YRG database. Idempotent. No seed rows in the leaderboard.
CREATE TABLE IF NOT EXISTS games (
 key TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, art TEXT NOT NULL,
 steam_id INTEGER, added INTEGER NOT NULL, author TEXT NOT NULL
);
-- split
CREATE INDEX IF NOT EXISTS games_author_added ON games(author,added);
-- split
CREATE UNIQUE INDEX IF NOT EXISTS games_steam ON games(steam_id) WHERE steam_id IS NOT NULL;
-- split
CREATE TABLE IF NOT EXISTS twitch_profiles (
 id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, avatar TEXT NOT NULL
);
-- split
CREATE TABLE IF NOT EXISTS twitch_votes (
 voter TEXT PRIMARY KEY NOT NULL REFERENCES twitch_profiles(id),
 game TEXT NOT NULL REFERENCES games(key), at INTEGER NOT NULL
);
-- split
CREATE INDEX IF NOT EXISTS twitch_votes_game ON twitch_votes(game,at);
-- split
CREATE TABLE IF NOT EXISTS auth_attempts (
 state_hash TEXT PRIMARY KEY NOT NULL, browser_hash TEXT NOT NULL, expires INTEGER NOT NULL
);
-- split
CREATE INDEX IF NOT EXISTS auth_attempts_expiry ON auth_attempts(expires);
-- split
CREATE TABLE IF NOT EXISTS auth_sessions (
 digest TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES twitch_profiles(id),
 client TEXT NOT NULL, expires INTEGER NOT NULL
);
-- split
CREATE INDEX IF NOT EXISTS auth_sessions_expiry ON auth_sessions(expires);
-- split
CREATE TABLE IF NOT EXISTS poll_revision (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision TEXT NOT NULL
);
-- split
INSERT OR IGNORE INTO poll_revision VALUES(1,lower(hex(randomblob(16))));
-- split
CREATE TRIGGER IF NOT EXISTS after_vote AFTER INSERT ON twitch_votes
 BEGIN UPDATE poll_revision SET revision=lower(hex(randomblob(16))) WHERE singleton=1; END;
-- split
CREATE TRIGGER IF NOT EXISTS after_undo AFTER DELETE ON twitch_votes
 BEGIN UPDATE poll_revision SET revision=lower(hex(randomblob(16))) WHERE singleton=1; END;
-- split
CREATE TRIGGER IF NOT EXISTS after_change AFTER UPDATE ON twitch_votes
 BEGIN UPDATE poll_revision SET revision=lower(hex(randomblob(16))) WHERE singleton=1; END;
-- split
CREATE TRIGGER IF NOT EXISTS after_profile AFTER UPDATE ON twitch_profiles
WHEN OLD.avatar!=NEW.avatar OR OLD.name!=NEW.name
 BEGIN UPDATE poll_revision SET revision=lower(hex(randomblob(16))) WHERE singleton=1; END;
-- split
CREATE TRIGGER IF NOT EXISTS after_game_update AFTER UPDATE ON games
 BEGIN UPDATE poll_revision SET revision=lower(hex(randomblob(16))) WHERE singleton=1; END;
-- split
CREATE TRIGGER IF NOT EXISTS after_game_insert AFTER INSERT ON games
 BEGIN UPDATE poll_revision SET revision=lower(hex(randomblob(16))) WHERE singleton=1; END;
-- split
CREATE TRIGGER IF NOT EXISTS after_game_delete AFTER DELETE ON games
 BEGIN UPDATE poll_revision SET revision=lower(hex(randomblob(16))) WHERE singleton=1; END;
