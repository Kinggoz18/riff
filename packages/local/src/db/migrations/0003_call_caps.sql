ALTER TABLE reservations ADD COLUMN units INTEGER NOT NULL DEFAULT 1;
ALTER TABLE reservations ADD COLUMN kind TEXT NOT NULL DEFAULT 'call';
ALTER TABLE reservations ADD COLUMN provider TEXT;
ALTER TABLE usage_entries ADD COLUMN provider TEXT;
ALTER TABLE usage_entries ADD COLUMN provider_job_id TEXT;
DELETE FROM secret_blobs WHERE name NOT IN ('replicate', 's3', 'fal');
