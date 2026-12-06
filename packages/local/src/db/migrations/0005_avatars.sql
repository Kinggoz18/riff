CREATE TABLE avatars (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  look TEXT NOT NULL,
  locked INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX avatars_owner ON avatars (owner_id, created_at DESC, id DESC);

CREATE TABLE avatar_views (
  id TEXT PRIMARY KEY,
  avatar_id TEXT NOT NULL REFERENCES avatars(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  UNIQUE (avatar_id, position)
);
