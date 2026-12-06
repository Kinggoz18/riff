CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  aspect_ratio TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX projects_owner_updated ON projects (owner_id, updated_at DESC, id DESC);

CREATE TABLE shots (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  duration_sec REAL NOT NULL,
  camera_preset_id TEXT,
  style_preset_id TEXT,
  start_from TEXT NOT NULL,
  start_image_asset_id TEXT,
  references_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, idx)
);

CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  source TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  duration_sec REAL,
  poster_key TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX assets_owner_created ON assets (owner_id, created_at DESC, id DESC);
CREATE INDEX assets_owner_kind ON assets (owner_id, kind, created_at DESC, id DESC);

CREATE TABLE refs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  notes TEXT NOT NULL,
  asset_ids_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX refs_owner_created ON refs (owner_id, created_at DESC, id DESC);
CREATE INDEX refs_owner_kind ON refs (owner_id, kind, created_at DESC, id DESC);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  max_attempts INTEGER NOT NULL,
  timeout_ms INTEGER NOT NULL,
  idempotency_key TEXT,
  group_id TEXT,
  run_after TEXT NOT NULL,
  checkpoint_json TEXT,
  progress_json TEXT,
  result_json TEXT,
  error_json TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  claim_token TEXT,
  lease_ms INTEGER,
  lease_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE UNIQUE INDEX jobs_idem ON jobs (owner_id, kind, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX jobs_claim ON jobs (status, run_after, created_at, id);
CREATE INDEX jobs_owner_created ON jobs (owner_id, created_at DESC, id DESC);
CREATE INDEX jobs_group ON jobs (owner_id, group_id, created_at DESC);

CREATE TABLE usage_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  entry_key TEXT NOT NULL,
  job_id TEXT,
  kind TEXT NOT NULL,
  model TEXT NOT NULL,
  units REAL NOT NULL,
  unit TEXT NOT NULL,
  cost_micro_usd INTEGER NOT NULL,
  cost_source TEXT NOT NULL,
  at TEXT NOT NULL,
  UNIQUE (user_id, entry_key)
);
CREATE INDEX usage_user_at ON usage_entries (user_id, at DESC, id DESC);
CREATE INDEX usage_job ON usage_entries (user_id, job_id, at DESC);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);

CREATE TABLE secret_blobs (
  name TEXT PRIMARY KEY,
  nonce BLOB NOT NULL,
  ciphertext BLOB NOT NULL,
  updated_at TEXT NOT NULL
);
