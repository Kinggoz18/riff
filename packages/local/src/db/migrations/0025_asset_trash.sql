-- Trash: a deleted file waits here, as its asset row was, until it is restored or purged (the deployment's `trash`).
-- Its row leaves `assets`, so nothing that reads assets sees it; its bytes stay in storage until the purge.
CREATE TABLE trashed_assets (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT,
  kind TEXT NOT NULL,
  source TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  duration_sec REAL,
  poster_key TEXT,
  created_at TEXT NOT NULL,
  trashed_at TEXT NOT NULL
);
CREATE INDEX trashed_assets_owner ON trashed_assets (owner_id, trashed_at DESC, id DESC);
CREATE INDEX trashed_assets_due ON trashed_assets (trashed_at, id);
