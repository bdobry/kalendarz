-- 2026-12-15: results remember when they were first entered (a correction no longer moves the match day),
-- and the derived league is kept in `snapshot`. Run once, before deploying the Worker that reads entered_at:
--   npx wrangler d1 execute fantasy-dart --remote --file=migrations/001-snapshot.sql
ALTER TABLE results ADD COLUMN entered_at TEXT;
UPDATE results SET entered_at = updated_at WHERE entered_at IS NULL;
CREATE TABLE IF NOT EXISTS snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  ver TEXT NOT NULL,
  rev INTEGER NOT NULL,
  valid_from INTEGER NOT NULL,
  valid_until INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
