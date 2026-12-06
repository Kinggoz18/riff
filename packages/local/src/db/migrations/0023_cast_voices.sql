-- The saved voice of a cast member: a short sample cut from a line the person approved, and the words that describe it.
-- Keyed by the Library person (a reference, an avatar or an asset id), so it travels into every plan and project; someone
-- who is in one project only is keyed by that project and cast id.
CREATE TABLE cast_voices (
  key TEXT NOT NULL PRIMARY KEY,
  owner_id TEXT NOT NULL,
  voice_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
) WITHOUT ROWID;
