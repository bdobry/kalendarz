CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  avatar TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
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
  updated_at TEXT NOT NULL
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
