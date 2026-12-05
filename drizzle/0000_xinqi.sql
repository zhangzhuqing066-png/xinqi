CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY,
    alias TEXT,
    alias_key TEXT UNIQUE,
    password_hash TEXT,
    password_salt TEXT,
    profile TEXT NOT NULL DEFAULT '{"nickname":"","avatar":"moon","region":"","tags":[]}',
    settings TEXT NOT NULL DEFAULT '{"enterToSend":true,"textSize":"standard","rememberNote":false}',
    memory_epoch INTEGER NOT NULL DEFAULT 0,
    likes TEXT NOT NULL DEFAULT '[]'
  );
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sessions (
    session_hash TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES people(id),
    original_guest_id TEXT REFERENCES people(id),
    expires_at INTEGER NOT NULL
  );
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS conversations (
    person_id TEXT NOT NULL REFERENCES people(id),
    character_id TEXT NOT NULL,
    messages TEXT NOT NULL DEFAULT '[]',
    memories TEXT NOT NULL DEFAULT '[]',
    score INTEGER NOT NULL DEFAULT 0,
    memory_version INTEGER NOT NULL DEFAULT 0,
    lock_key TEXT,
    lock_at INTEGER,
    PRIMARY KEY(person_id, character_id)
  );
