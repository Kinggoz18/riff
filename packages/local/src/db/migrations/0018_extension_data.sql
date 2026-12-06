-- What an extension keeps. Riff owns the table and the connection; an extension reaches it only through the storage calls
-- (get, set, delete, list), always inside its own id, never with SQL of its own.
CREATE TABLE extension_data (
  extension_id TEXT NOT NULL,
  collection TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (extension_id, collection, key)
) WITHOUT ROWID;
