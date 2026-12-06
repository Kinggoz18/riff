ALTER TABLE generations ADD COLUMN source_asset_id TEXT;
ALTER TABLE generations ADD COLUMN recast_mode TEXT;
ALTER TABLE generations ADD COLUMN motion_guide TEXT;
ALTER TABLE generations ADD COLUMN draft_sha256 TEXT;
CREATE INDEX generations_source ON generations (source_asset_id);
