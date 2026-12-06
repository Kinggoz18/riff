CREATE TABLE generations (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  prompt TEXT NOT NULL,
  model TEXT NOT NULL,
  params_json TEXT NOT NULL,
  references_json TEXT NOT NULL,
  job_id TEXT,
  output_asset_id TEXT,
  seed INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX generations_owner ON generations (owner_id, created_at DESC, id DESC);
CREATE INDEX generations_job ON generations (job_id);

ALTER TABLE shots ADD COLUMN latest_generation_id TEXT;
