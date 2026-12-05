CREATE TABLE IF NOT EXISTS administration_sessions (
    token_hash TEXT PRIMARY KEY,
    credential_version TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS administration_workflow (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL,
    settings TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS chat_activity (
    person_id TEXT PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
    tab_id TEXT NOT NULL,
    character_id TEXT NOT NULL,
    seen_at INTEGER NOT NULL
  );
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS chat_usage_daily (
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    character_id TEXT NOT NULL,
    day TEXT NOT NULL,
    active_ms INTEGER NOT NULL DEFAULT 0,
    last_at INTEGER NOT NULL,
    PRIMARY KEY(person_id, character_id, day)
  );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS chat_usage_by_day ON chat_usage_daily(day, person_id);
