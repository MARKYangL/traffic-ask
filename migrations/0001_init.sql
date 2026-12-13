-- Traffic Ask, D1 (SQLite). Records and cameras are copies of Traffic Watch's published data;
-- usage and inflight hold the daily cap on model calls and the questions being answered.
-- day, hour and weekday (0 = Monday) are Pacific time, worked out when the record is written, and
-- the statistics are computed in SQL: the Worker itself has only 10 ms of CPU per request.
CREATE TABLE IF NOT EXISTS records (
  cam TEXT NOT NULL,
  t TEXT NOT NULL, -- ISO time, UTC
  body TEXT NOT NULL, -- the record as JSON
  day TEXT NOT NULL,
  hour INTEGER NOT NULL,
  weekday INTEGER NOT NULL,
  ok INTEGER NOT NULL, -- status "ok"
  trusted INTEGER NOT NULL, -- not flagged few-vehicles or implausible
  p50 REAL, -- the window's median speed, mph
  vehicles INTEGER NOT NULL,
  speeding INTEGER NOT NULL,
  reason TEXT, -- why a window was skipped
  PRIMARY KEY (cam, t)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS cameras (
  id TEXT PRIMARY KEY,
  body TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS usage (
  day TEXT PRIMARY KEY, -- Pacific date
  calls INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS inflight (
  day TEXT NOT NULL,
  id TEXT NOT NULL,
  started INTEGER NOT NULL, -- ms since 1970
  PRIMARY KEY (day, id)
) WITHOUT ROWID;
