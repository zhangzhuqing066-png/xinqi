CREATE TABLE IF NOT EXISTS user_moments (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES people(id),
    request_id TEXT NOT NULL,
    character_id TEXT NOT NULL,
    message TEXT NOT NULL,
    image TEXT,
    posted_at INTEGER NOT NULL,
    liked INTEGER NOT NULL DEFAULT 0,
    ai_liked INTEGER NOT NULL DEFAULT 0,
    UNIQUE(person_id, request_id)
  );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS user_moments_feed ON user_moments (person_id, posted_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS moment_comments (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES people(id),
    moment_id TEXT NOT NULL,
    request_id TEXT,
    character_id TEXT,
    message TEXT NOT NULL,
    posted_at INTEGER NOT NULL,
    UNIQUE(person_id, request_id)
  );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS moment_comments_thread ON moment_comments (person_id, moment_id, posted_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS moment_comments_recent ON moment_comments (person_id, posted_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS moment_locks (
    person_id TEXT PRIMARY KEY REFERENCES people(id),
    lock_key TEXT NOT NULL,
    lock_at INTEGER NOT NULL
  );
