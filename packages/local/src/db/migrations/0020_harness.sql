CREATE TABLE harness_verdicts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  take_id TEXT NOT NULL,
  spec_hash TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_hash TEXT NOT NULL,
  scores_json TEXT NOT NULL DEFAULT '{}',
  verdict TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX harness_verdicts_owner ON harness_verdicts (owner_id, created_at DESC);
CREATE INDEX harness_verdicts_take ON harness_verdicts (take_id);
