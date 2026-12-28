-- YRG quick battles. Run once on the existing manual schema before publishing.
-- Safe to re-run. No seed data or changes to existing tables or triggers.
CREATE TABLE IF NOT EXISTS yrg_quick_battles (
 id INTEGER PRIMARY KEY,
 games TEXT NOT NULL CHECK(json_valid(games) AND json_array_length(games)=2),
 created_by TEXT NOT NULL REFERENCES twitch_profiles(id),
 opened_ms INTEGER NOT NULL,
 closed_ms INTEGER,
 closed_by TEXT REFERENCES twitch_profiles(id),
 score0 INTEGER NOT NULL DEFAULT 0 CHECK(score0>=0),
 score1 INTEGER NOT NULL DEFAULT 0 CHECK(score1>=0),
 CHECK ((closed_ms IS NULL)=(closed_by IS NULL))
);
-- split
CREATE UNIQUE INDEX IF NOT EXISTS yrg_quick_one_open ON yrg_quick_battles((1)) WHERE closed_ms IS NULL;
-- split
CREATE TABLE IF NOT EXISTS yrg_quick_votes (
 battle INTEGER NOT NULL REFERENCES yrg_quick_battles(id),
 voter TEXT NOT NULL REFERENCES twitch_profiles(id),
 side INTEGER NOT NULL CHECK(side IN(0,1)),
 at INTEGER NOT NULL,
 PRIMARY KEY(battle,voter)
);
-- split
CREATE INDEX IF NOT EXISTS yrg_quick_strip ON yrg_quick_votes(battle,side,at DESC,voter);
-- split
-- Counts and votes commit together. Voting and undo only insert/delete.
CREATE TRIGGER IF NOT EXISTS yrg_quick_add AFTER INSERT ON yrg_quick_votes
BEGIN
 UPDATE yrg_quick_battles SET score0=score0+(NEW.side=0),score1=score1+(NEW.side=1)
 WHERE id=NEW.battle;
END;
-- split
CREATE TRIGGER IF NOT EXISTS yrg_quick_remove AFTER DELETE ON yrg_quick_votes
BEGIN
 UPDATE yrg_quick_battles SET score0=score0-(OLD.side=0),score1=score1-(OLD.side=1)
 WHERE id=OLD.battle;
END;
