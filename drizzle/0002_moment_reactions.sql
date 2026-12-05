CREATE TABLE IF NOT EXISTS moment_reactions (
    moment_id TEXT PRIMARY KEY REFERENCES user_moments(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES people(id),
    image_summary TEXT NOT NULL DEFAULT '',
    available_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    lease_token TEXT,
    lease_until INTEGER,
    finished_at INTEGER
  );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS moment_reactions_due ON moment_reactions (available_at) WHERE finished_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS moment_reactions_owner ON moment_reactions (person_id, available_at) WHERE finished_at IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS moment_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    moment_id TEXT NOT NULL UNIQUE REFERENCES user_moments(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES people(id),
    read_at INTEGER
  );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS moment_notifications_unread ON moment_notifications (person_id, id) WHERE read_at IS NULL;
