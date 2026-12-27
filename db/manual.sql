-- Additive. Apply on top of the existing scheduled schema. This file does
-- not switch clocks. Statements are separated by lines reading "-- split".
CREATE TABLE IF NOT EXISTS yrg_manual (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 captured_ms INTEGER NOT NULL,
 prior_opens INTEGER,
 prior_ready INTEGER,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 timers TEXT CHECK(timers IS NULL OR json_valid(timers)),
 admins TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(admins)),
 admitted_ms INTEGER NOT NULL DEFAULT 0,
 actor TEXT,
 operation TEXT,
 changed_ms INTEGER
);
-- split
CREATE TABLE IF NOT EXISTS yrg_manual_audit (
 version INTEGER PRIMARY KEY,
 actor TEXT NOT NULL,
 operation TEXT NOT NULL,
 changed_ms INTEGER NOT NULL,
 timers TEXT NOT NULL,
 admins TEXT NOT NULL
);
-- split
CREATE TRIGGER IF NOT EXISTS yrg_manual_record AFTER UPDATE OF version ON yrg_manual
BEGIN
 INSERT INTO yrg_manual_audit(version,actor,operation,changed_ms,timers,admins)
 VALUES(NEW.version,NEW.actor,NEW.operation,NEW.changed_ms,NEW.timers,NEW.admins);
END;
-- split
-- The old build starts every ballot transaction by updating this column.
-- Fence off old writers only after the separate handoff has committed.
CREATE TRIGGER IF NOT EXISTS yrg_manual_fence BEFORE UPDATE OF admitted_ms ON yrg26_clock
WHEN EXISTS(SELECT 1 FROM yrg_manual WHERE singleton=1)
BEGIN
 SELECT RAISE(ABORT,'Tournament clock has changed');
END;
