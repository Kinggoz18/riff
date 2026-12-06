ALTER TABLE assets ADD COLUMN name TEXT;

-- Preserve uploaded pictures already used directly as generation references.
INSERT INTO refs (id, owner_id, kind, name, notes, asset_ids_json, created_at, updated_at)
SELECT 'reference_upload_' || a.id, a.owner_id, 'character',
       COALESCE(a.name, 'Uploaded reference'), '', json_array(a.id), a.created_at, a.created_at
FROM assets a
WHERE a.source = 'upload' AND a.kind = 'image'
  AND NOT EXISTS (
    SELECT 1 FROM refs r, json_each(CASE WHEN json_valid(r.asset_ids_json) THEN r.asset_ids_json ELSE '[]' END) item
    WHERE r.owner_id = a.owner_id AND item.value = a.id
  )
  AND EXISTS (
    SELECT 1 FROM generations g, json_each(CASE WHEN json_valid(g.references_json) THEN g.references_json ELSE '[]' END) ref
    WHERE g.owner_id = a.owner_id
      AND json_extract(ref.value, '$.source.type') = 'asset'
      AND json_extract(ref.value, '$.source.id') = a.id
  );
