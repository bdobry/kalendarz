-- 2026-12-22: a message can answer another one (reply_to), and the chat knows how far everyone has read it.
-- Run once, before deploying the Worker that reads them:
--   npx wrangler d1 execute fantasy-dart --remote --file=migrations/002-chat-replies-reads.sql
ALTER TABLE comments ADD COLUMN reply_to INTEGER;
CREATE TABLE IF NOT EXISTS chat_reads (
  user_id INTEGER PRIMARY KEY,
  last_id INTEGER NOT NULL,
  at TEXT NOT NULL
);
