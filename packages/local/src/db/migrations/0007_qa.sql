CREATE TABLE qa_scores (
  id TEXT PRIMARY KEY,
  generation_id TEXT NOT NULL,
  shot_id TEXT,
  take INTEGER NOT NULL,
  identity INTEGER NOT NULL,
  style INTEGER NOT NULL,
  motion INTEGER NOT NULL,
  status TEXT NOT NULL,
  job_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX qa_shot ON qa_scores (shot_id, created_at DESC, id DESC);
CREATE INDEX qa_generation ON qa_scores (generation_id, take DESC, id DESC);

CREATE TABLE tags (
  asset_id TEXT NOT NULL,
  tag TEXT NOT NULL,
  PRIMARY KEY (asset_id, tag)
);
CREATE INDEX tags_tag ON tags (tag, asset_id);
