-- D1 schema for the experience hub
CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL DEFAULT 'atom',
  title TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'misc/general',
  evidence TEXT NOT NULL DEFAULT 'L0',
  description TEXT,
  sg TEXT,
  embed_text TEXT,
  triggers TEXT,
  aliases TEXT,
  tags TEXT,
  workflow TEXT,
  resources TEXT,
  conditions TEXT,
  source TEXT,
  device TEXT,
  content_hash TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  search_text TEXT,
  desc_zh TEXT
);
CREATE INDEX IF NOT EXISTS idx_entries_category ON entries(category);
CREATE INDEX IF NOT EXISTS idx_entries_version ON entries(version);
CREATE INDEX IF NOT EXISTS idx_entries_hash ON entries(content_hash);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
INSERT OR IGNORE INTO meta (k, v) VALUES ('version', '0');
