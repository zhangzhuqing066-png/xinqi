CREATE TABLE IF NOT EXISTS monitor_user_days (
  day TEXT NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  PRIMARY KEY (day, person_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS monitor_chat_users (
  person_id TEXT PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
  first_open_at INTEGER NOT NULL,
  first_sent_at INTEGER
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS monitor_chat_turns (
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('success', 'error', 'handled')),
  completed INTEGER NOT NULL CHECK (completed IN (0, 1)),
  elapsed_ms INTEGER NOT NULL,
  token_count INTEGER,
  PRIMARY KEY (person_id, character_id, request_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS monitor_turns_by_time ON monitor_chat_turns(started_at);
