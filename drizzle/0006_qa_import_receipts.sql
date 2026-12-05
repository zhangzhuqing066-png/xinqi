CREATE TABLE IF NOT EXISTS qa_import_receipts (
  id TEXT PRIMARY KEY,
  imported_at INTEGER NOT NULL,
  accounts INTEGER NOT NULL,
  chat_turns INTEGER NOT NULL,
  messages INTEGER NOT NULL,
  memories INTEGER NOT NULL
);
