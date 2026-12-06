ALTER TABLE projects ADD COLUMN world_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE shots ADD COLUMN mood TEXT NOT NULL DEFAULT '';
ALTER TABLE shots ADD COLUMN lighting TEXT NOT NULL DEFAULT '';
ALTER TABLE shots ADD COLUMN cut TEXT NOT NULL DEFAULT 'continue';
CREATE TABLE recipes (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT 'custom',
  parent_id TEXT,
  world_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX recipes_owner ON recipes (owner_id, updated_at DESC, id DESC);
