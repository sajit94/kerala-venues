-- Community suggestions: who added a place, and when, for the daily limit.
ALTER TABLE venues ADD COLUMN submitted_by INTEGER REFERENCES users(id);
ALTER TABLE venues ADD COLUMN created_at TEXT;
CREATE INDEX IF NOT EXISTS venues_submitted ON venues(submitted_by, created_at);
