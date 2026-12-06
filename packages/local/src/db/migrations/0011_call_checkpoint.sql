-- Keep active call-cap records attached when collecting a saved prediction.
UPDATE jobs
SET checkpoint_json = json_remove(
  json_set(checkpoint_json, '$.callId', json_extract(checkpoint_json, '$.reservationId')),
  '$.reservationId'
)
WHERE json_valid(checkpoint_json) AND json_type(checkpoint_json, '$.reservationId') IS NOT NULL;
