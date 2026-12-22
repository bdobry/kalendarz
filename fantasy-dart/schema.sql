CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  avatar TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_seen TEXT -- existing databases: ALTER TABLE users ADD COLUMN last_seen TEXT
);
-- Every save is a new row; scoring uses the version saved before each match started.
CREATE TABLE IF NOT EXISTS squads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  saved_at TEXT NOT NULL,
  picks TEXT NOT NULL,
  captain TEXT NOT NULL,
  vice TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS results (
  match_id INTEGER PRIMARY KEY,
  s1 INTEGER NOT NULL,
  s2 INTEGER NOT NULL,
  stats TEXT NOT NULL,
  updated_at TEXT NOT NULL,   -- last change (a correction moves it)
  entered_at TEXT             -- first entry: decides the match day when there is no planned time (migrations/001)
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- One champion tip per user (bonus points for how far the tipped player gets).
CREATE TABLE IF NOT EXISTS champ_picks (
  user_id INTEGER PRIMARY KEY,
  player TEXT NOT NULL,
  saved_at TEXT NOT NULL
);
-- Comments under a match (match_id 0 = the league-wide thread) and emoji reactions on a match ("m101") or a comment ("c5").
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reply_to INTEGER            -- the comment this one answers (migrations/002)
);
-- How far each user has read the league-wide thread (the small faces under a message). Outside the snapshot: never bumps rev.
CREATE TABLE IF NOT EXISTS chat_reads (
  user_id INTEGER PRIMARY KEY,
  last_id INTEGER NOT NULL,
  at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reactions (
  target TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  emoji TEXT NOT NULL,
  PRIMARY KEY (target, user_id, emoji)
);
-- Published start time of single matches (display only; scoring uses the session / round start).
CREATE TABLE IF NOT EXISTS schedule (
  match_id INTEGER PRIMARY KEY,
  planned TEXT NOT NULL
);
-- Web Push subscriptions (one per browser/device). prefs = {"window":true,"reminder":true,"mine":true,"daily":true,"chat":false}.
-- Existing databases: every statement here is IF NOT EXISTS, so just run the file again:
--   npx wrangler d1 execute fantasy-dart --remote --file=schema.sql
CREATE TABLE IF NOT EXISTS push_subs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  prefs TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_ok TEXT,
  fails INTEGER NOT NULL DEFAULT 0
);
-- Special cards a user has earned (9-darter, 170, giant killer, manager of the day). Stored so they stay for good;
-- (user_id, kind, ref) names one card: ref = "<matchId>:p1|p2" or the day key. data = JSON snapshot for drawing it.
CREATE TABLE IF NOT EXISTS cards (
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,
  day TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, ref)
);
-- The derived league (see src/league.js): one row, recomputed whenever `rev` moves, the code changes or the clock
-- passes a moment that matters. Never a source of truth; deleting the row is always safe.
CREATE TABLE IF NOT EXISTS snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  ver TEXT NOT NULL,
  rev INTEGER NOT NULL,
  valid_from INTEGER NOT NULL,
  valid_until INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
-- How a match went, leg by leg (src/tape.js). "[]" = looked for, not to be had. Never used for points.
CREATE TABLE IF NOT EXISTS tapes (
  match_id INTEGER PRIMARY KEY,
  legs TEXT NOT NULL,
  saved_at TEXT NOT NULL
);
