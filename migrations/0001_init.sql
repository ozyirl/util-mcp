-- Small key/value store shared by modules (OAuth tokens, sync state).
CREATE TABLE IF NOT EXISTS kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- X bookmarks. saved_at = when this Worker first saw the bookmark.
CREATE TABLE IF NOT EXISTS x_bookmarks (
  id              TEXT PRIMARY KEY,
  text            TEXT NOT NULL,
  author_id       TEXT,
  author_username TEXT,
  author_name     TEXT,
  created_at      TEXT,
  saved_at        TEXT NOT NULL,
  raw             TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_x_bookmarks_saved_at ON x_bookmarks(saved_at);
CREATE INDEX IF NOT EXISTS idx_x_bookmarks_author ON x_bookmarks(author_username);
