CREATE TABLE jobs (id TEXT PRIMARY KEY, checkpoint_json TEXT);
INSERT INTO jobs VALUES
  ('saved', '{"predictionId":"pred_saved","reservationId":"call_saved","stages":[{"name":"draft","state":"running"}]}'),
  ('current', '{"predictionId":"pred_current","callId":"call_current"}'),
  ('empty', NULL);
