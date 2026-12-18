ALTER TABLE runs ADD COLUMN owner TEXT NOT NULL DEFAULT 'default';
CREATE INDEX IF NOT EXISTS runs_owner_id ON runs(owner, id);
