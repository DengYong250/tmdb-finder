-- Old nudges had no event time. Keep them NULL rather than assigning the migration time.
ALTER TABLE nudges ADD COLUMN created_at TEXT;
CREATE INDEX nudges_request_time ON nudges(request_id,created_at DESC);
UPDATE meta SET value='2' WHERE key='cloud_schema';
