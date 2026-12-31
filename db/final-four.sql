-- One independent event. No updates to the prior poll, bracket, timers or roster.
-- Run in order. The last statement enables the singleton only after setup.
CREATE TABLE IF NOT EXISTS yrg_four (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 settings TEXT NOT NULL DEFAULT '{"keys":[],"locked":false,"plan":{"defaults":[1200,2100],"overrides":{}}}' CHECK(json_valid(settings)),
 actor TEXT, operation TEXT, changed_ms INTEGER
);
-- split
CREATE TABLE IF NOT EXISTS yrg_four_round (
 id INTEGER PRIMARY KEY,
 match_no INTEGER NOT NULL CHECK(match_no BETWEEN 1 AND 3),
 start_ms INTEGER NOT NULL,
 end_ms INTEGER NOT NULL CHECK(end_ms>=start_ms),
 seconds INTEGER NOT NULL CHECK(seconds BETWEEN 1 AND 86400),
 token INTEGER NOT NULL,
 retired INTEGER NOT NULL DEFAULT 0 CHECK(retired IN(0,1)),
 revision INTEGER NOT NULL DEFAULT 0,
 score0 INTEGER NOT NULL DEFAULT 0 CHECK(score0>=0),
 score1 INTEGER NOT NULL DEFAULT 0 CHECK(score1>=0)
);
-- split
CREATE TABLE IF NOT EXISTS yrg_four_vote (
 round_id INTEGER NOT NULL REFERENCES yrg_four_round(id),
 voter TEXT NOT NULL REFERENCES twitch_profiles(id),
 side INTEGER NOT NULL CHECK(side IN(0,1)),
 at INTEGER NOT NULL,
 PRIMARY KEY(round_id,voter)
);
-- split
CREATE INDEX IF NOT EXISTS yrg_four_strip ON yrg_four_vote(round_id,side,at DESC,voter);
-- split
INSERT INTO yrg_four(singleton)
 SELECT 1 WHERE EXISTS(SELECT 1 FROM sqlite_master
  WHERE type='index' AND name='yrg_four_strip' AND tbl_name='yrg_four_vote')
 ON CONFLICT(singleton) DO NOTHING;
