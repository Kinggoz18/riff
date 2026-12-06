CREATE TABLE artifact_takes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sha256 TEXT NOT NULL,
  kind TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  content_type TEXT NOT NULL,
  parents_json TEXT NOT NULL,
  inputs_hash TEXT NOT NULL,
  inputs_json TEXT NOT NULL,
  job_id TEXT,
  project_id TEXT,
  quality TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX artifact_takes_sha ON artifact_takes(sha256, created_at);
