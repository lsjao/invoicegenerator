-- Shared daily log: what the server keeps. Names, day rates, property codes and log text only.
-- No bank details, no invoices, no setup files.
CREATE TABLE IF NOT EXISTS tokens (
  id         TEXT PRIMARY KEY,
  role       TEXT NOT NULL CHECK (role IN ('vadim')),
  label      TEXT NOT NULL,
  hash       TEXT NOT NULL UNIQUE,          -- SHA-256 of the token; the token itself is never stored
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  last_seen  TEXT
);
CREATE TABLE IF NOT EXISTS logs (           -- every version is kept; the latest for a week is the current one
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  week       TEXT NOT NULL,                 -- the Monday, YYYY-MM-DD
  text       TEXT NOT NULL,
  author     TEXT NOT NULL,                 -- 'vadim' or 'admin'
  token_id   TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS logs_week ON logs (week, id);
CREATE TABLE IF NOT EXISTS kv (             -- 'directory': people with day rates, properties
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
