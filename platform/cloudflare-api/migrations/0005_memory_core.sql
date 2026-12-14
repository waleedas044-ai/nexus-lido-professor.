PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS memory_items (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'note' CHECK (source_type IN ('note','file','project','conversation')),
  tags_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memory_owner_updated
  ON memory_items(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_memory_project_updated
  ON memory_items(project_id, updated_at DESC);
