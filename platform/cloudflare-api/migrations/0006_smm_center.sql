CREATE TABLE IF NOT EXISTS smm_provider_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  api_key_ciphertext TEXT NOT NULL,
  api_key_iv TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS smm_services (
  service_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  provider_rate REAL NOT NULL CHECK (provider_rate >= 0),
  min_quantity INTEGER NOT NULL CHECK (min_quantity >= 0),
  max_quantity INTEGER NOT NULL CHECK (max_quantity >= min_quantity),
  refill_enabled INTEGER NOT NULL DEFAULT 0 CHECK (refill_enabled IN (0,1)),
  cancel_enabled INTEGER NOT NULL DEFAULT 0 CHECK (cancel_enabled IN (0,1)),
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0,1)),
  sell_rate REAL,
  synced_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_smm_services_active_category ON smm_services(active, category);

CREATE TABLE IF NOT EXISTS smm_order_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  service_id INTEGER NOT NULL REFERENCES smm_services(service_id),
  target_url TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  quoted_total REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'review',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_smm_order_requests_user_created ON smm_order_requests(user_id, created_at);
