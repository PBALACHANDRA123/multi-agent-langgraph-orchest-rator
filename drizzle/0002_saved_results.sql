CREATE TABLE saved_results (
 owner_id TEXT NOT NULL,
 project TEXT NOT NULL,
 result TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY (owner_id,project)
);
