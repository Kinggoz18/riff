-- Where in a film a file belongs: the film, its shot, and what it is for there (packages/core/src/asset-place.ts). Neither id is a
-- foreign key: a file outlives its film. The Assets page groups by them.
ALTER TABLE assets ADD COLUMN project_id TEXT;
ALTER TABLE assets ADD COLUMN shot_id TEXT;
ALTER TABLE assets ADD COLUMN part TEXT;
ALTER TABLE trashed_assets ADD COLUMN project_id TEXT;
ALTER TABLE trashed_assets ADD COLUMN shot_id TEXT;
ALTER TABLE trashed_assets ADD COLUMN part TEXT;
CREATE INDEX assets_place ON assets (owner_id, project_id, created_at DESC, id DESC);

-- Files made before this: read once from the jobs that made them, as jobPlace reads a job.
UPDATE assets SET project_id = m.project_id, shot_id = m.shot_id, part = m.part
FROM (
  SELECT owner_id, json_extract(result_json, '$.assetId') AS asset_id, json_extract(payload_json, '$.projectId') AS project_id, json_extract(payload_json, '$.shotId') AS shot_id,
         CASE WHEN json_extract(payload_json, '$.quality') = 'final' THEN 'hd' ELSE 'clip' END AS part
  FROM jobs WHERE kind = 'video' AND status = 'succeeded' AND json_valid(payload_json) AND json_valid(result_json) AND json_extract(payload_json, '$.shotId') IS NOT NULL
) AS m
WHERE assets.id = m.asset_id AND assets.owner_id = m.owner_id AND assets.project_id IS NULL AND m.project_id IS NOT NULL;
UPDATE assets SET project_id = m.project_id, shot_id = m.shot_id, part = m.part
FROM (
  SELECT owner_id, json_extract(result_json, '$.assetId') AS asset_id, COALESCE(json_extract(payload_json, '$.take.projectId'), json_extract(payload_json, '$.planner.projectId')) AS project_id,
         COALESCE(json_extract(payload_json, '$.take.shotId'), json_extract(payload_json, '$.planner.shotId')) AS shot_id, 'clip' AS part
  FROM jobs WHERE kind = 'edit' AND status = 'succeeded' AND json_valid(payload_json) AND json_valid(result_json) AND COALESCE(json_extract(payload_json, '$.take.shotId'), json_extract(payload_json, '$.planner.shotId')) IS NOT NULL
) AS m
WHERE assets.id = m.asset_id AND assets.owner_id = m.owner_id AND assets.project_id IS NULL AND m.project_id IS NOT NULL;
UPDATE assets SET project_id = m.project_id, shot_id = m.shot_id, part = m.part
FROM (
  SELECT owner_id, json_extract(result_json, '$.assetId') AS asset_id, json_extract(payload_json, '$.projectId') AS project_id, NULL AS shot_id,
         CASE WHEN json_extract(payload_json, '$.quality') = 'final' THEN 'film-hd' ELSE 'film' END AS part
  FROM jobs WHERE kind IN ('stitch', 'export') AND status = 'succeeded' AND json_valid(payload_json) AND json_valid(result_json)
) AS m
WHERE assets.id = m.asset_id AND assets.owner_id = m.owner_id AND assets.project_id IS NULL AND m.project_id IS NOT NULL;
UPDATE assets SET project_id = m.project_id, shot_id = m.shot_id, part = m.part
FROM (
  SELECT owner_id, made.value AS asset_id, COALESCE(json_extract(payload_json, '$.castSheet.projectId'), json_extract(payload_json, '$.projectId')) AS project_id,
         CASE WHEN json_extract(payload_json, '$.castSheet.projectId') IS NULL THEN json_extract(payload_json, '$.shotId') END AS shot_id,
         CASE WHEN json_extract(payload_json, '$.castSheet.projectId') IS NOT NULL THEN 'cast' WHEN json_extract(payload_json, '$.shotPicture') = 'end' THEN 'end' ELSE 'start' END AS part
  FROM jobs , json_each(result_json, '$.assetIds') AS made WHERE kind = 'image' AND status = 'succeeded' AND json_valid(payload_json) AND json_valid(result_json) AND COALESCE(json_extract(payload_json, '$.castSheet.projectId'), json_extract(payload_json, '$.shotId')) IS NOT NULL
) AS m
WHERE assets.id = m.asset_id AND assets.owner_id = m.owner_id AND assets.project_id IS NULL AND m.project_id IS NOT NULL;
-- A finished job is kept for a while only: what a shot still uses is read from the shot.
UPDATE assets SET project_id = m.project_id, shot_id = m.shot_id, part = m.part
FROM (
  SELECT p.owner_id, s.start_image_asset_id AS asset_id, s.project_id, s.id AS shot_id, 'start' AS part
  FROM shots s JOIN projects p ON p.id = s.project_id JOIN assets a ON a.id = s.start_image_asset_id AND a.source = 'generated'
) AS m
WHERE assets.id = m.asset_id AND assets.owner_id = m.owner_id AND assets.project_id IS NULL AND m.project_id IS NOT NULL;
UPDATE assets SET project_id = m.project_id, shot_id = m.shot_id, part = m.part
FROM (
  SELECT p.owner_id, s.end_image_asset_id AS asset_id, s.project_id, s.id AS shot_id, 'end' AS part
  FROM shots s JOIN projects p ON p.id = s.project_id JOIN assets a ON a.id = s.end_image_asset_id AND a.source = 'generated'
) AS m
WHERE assets.id = m.asset_id AND assets.owner_id = m.owner_id AND assets.project_id IS NULL AND m.project_id IS NOT NULL;
UPDATE assets SET project_id = m.project_id, shot_id = m.shot_id, part = m.part
FROM (
  SELECT p.owner_id, g.output_asset_id AS asset_id, s.project_id, s.id AS shot_id, 'clip' AS part
  FROM shots s JOIN projects p ON p.id = s.project_id JOIN generations g ON g.id = s.latest_generation_id
) AS m
WHERE assets.id = m.asset_id AND assets.owner_id = m.owner_id AND assets.project_id IS NULL AND m.project_id IS NOT NULL;
