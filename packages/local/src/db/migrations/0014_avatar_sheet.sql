ALTER TABLE avatars ADD COLUMN style_pack_id TEXT;
ALTER TABLE avatars ADD COLUMN traits_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE avatars ADD COLUMN source_asset_id TEXT;
