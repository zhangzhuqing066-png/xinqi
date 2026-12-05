CREATE TABLE IF NOT EXISTS companion_relationships (
    person_id TEXT NOT NULL,
    character_id TEXT NOT NULL,
    score INTEGER NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
    details TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY (person_id, character_id),
    FOREIGN KEY (person_id, character_id) REFERENCES conversations(person_id, character_id) ON DELETE CASCADE
  );
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS account_maturity (
    person_id TEXT PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
    status INTEGER NOT NULL CHECK (status IN (-1, 1)),
    revision INTEGER NOT NULL DEFAULT 1
  );
