-- Shared schema for Cloudflare D1, Turso/libSQL and the local SQLite preview.
-- Keep migrations immutable once released. No demo data, credentials or sessions are seeded.
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY, catalog_key TEXT NOT NULL UNIQUE, title TEXT NOT NULL, original TEXT NOT NULL,
  year INTEGER, kind TEXT NOT NULL, poster TEXT NOT NULL, nickname TEXT NOT NULL, note TEXT NOT NULL,
  status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, demo INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS requests_created ON requests(created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS requests_status ON requests(status,created_at DESC);
CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL REFERENCES requests(id), status TEXT NOT NULL,
  message TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS history_request ON history(request_id,id DESC);
CREATE TABLE IF NOT EXISTS supporters (
  request_id INTEGER NOT NULL REFERENCES requests(id), visitor TEXT NOT NULL,
  PRIMARY KEY(request_id,visitor)
);
CREATE TABLE IF NOT EXISTS nudges (
  request_id INTEGER NOT NULL REFERENCES requests(id), visitor TEXT NOT NULL,
  PRIMARY KEY(request_id,visitor)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS admin_sessions (token_hash TEXT PRIMARY KEY NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS admin_sessions_expiry ON admin_sessions(expires_at);
CREATE TABLE IF NOT EXISTS rate_limits (bucket TEXT PRIMARY KEY NOT NULL, hits INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS rate_limits_expiry ON rate_limits(expires_at);
INSERT INTO meta(key,value) VALUES ('cloud_schema','1') ON CONFLICT(key) DO NOTHING;
