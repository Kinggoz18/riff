CREATE TABLE project_sequences (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  epoch TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  state_json TEXT NOT NULL
);
