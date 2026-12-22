-- 2026-12-22: how a match went, leg by leg (see src/tape.js). Run once, before deploying the Worker that reads it:
--   npx wrangler d1 execute fantasy-dart --remote --file=migrations/002-tapes.sql
CREATE TABLE IF NOT EXISTS tapes (
  match_id INTEGER PRIMARY KEY,
  legs TEXT NOT NULL,
  saved_at TEXT NOT NULL
);
