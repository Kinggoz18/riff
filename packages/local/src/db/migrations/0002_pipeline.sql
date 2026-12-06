CREATE TABLE artifacts (
  sha256 TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  content_type TEXT NOT NULL,
  parents_json TEXT NOT NULL DEFAULT '[]',
  inputs_hash TEXT NOT NULL,
  inputs_json TEXT NOT NULL,
  job_id TEXT,
  project_id TEXT,
  quality TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX artifacts_job ON artifacts(job_id);
CREATE INDEX artifacts_project ON artifacts(project_id, created_at);

CREATE TABLE reservations (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  project_id TEXT,
  estimate_micro_usd INTEGER NOT NULL,
  settled_micro_usd INTEGER,
  prediction_id TEXT,
  state TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  settled_at INTEGER
);
CREATE INDEX reservations_open ON reservations(state, project_id);
CREATE INDEX reservations_job ON reservations(job_id);

CREATE TABLE agent_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT,
  project_id TEXT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  stage TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX agent_log_job ON agent_log(job_id, id);

CREATE TABLE gates (
  job_id TEXT NOT NULL,
  gate TEXT NOT NULL,
  artifact_sha256 TEXT NOT NULL,
  approved_at INTEGER,
  PRIMARY KEY (job_id, gate)
);
