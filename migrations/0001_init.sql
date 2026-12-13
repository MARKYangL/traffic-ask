-- Traffic Ask, D1 (SQLite). Records and cameras are copies of Traffic Watch's published data;
-- usage and inflight hold the daily cap on model calls and the questions being answered.
CREATE TABLE IF NOT EXISTS records (
  cam TEXT NOT NULL,
  t TEXT NOT NULL, -- ISO time, UTC
  body TEXT NOT NULL, -- the record as JSON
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
