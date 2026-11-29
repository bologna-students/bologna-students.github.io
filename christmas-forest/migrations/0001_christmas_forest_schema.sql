-- Christmas Forest v1. Fresh dedicated D1 only; not yet applied to any database.
-- D1 enforces foreign keys by default; changing PRAGMA foreign_keys inside a
-- D1 migration is unsupported. Local tests enable it on their SQLite handle.

CREATE TABLE IF NOT EXISTS christmas_trees (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 28),
  wish TEXT NOT NULL CHECK(length(wish) BETWEEN 1 AND 42),
  tree_style TEXT NOT NULL CHECK(tree_style IN ('forest','mint','blue')),
  scene_style TEXT NOT NULL CHECK(scene_style IN ('night','dusk','day')),
  lights_on INTEGER NOT NULL CHECK(lights_on IN (0,1)),
  ornament_json TEXT NOT NULL CHECK(length(ornament_json) <= 15000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','hidden')),
  star_count INTEGER NOT NULL DEFAULT 0 CHECK(star_count >= 0),
  owner_token_hash TEXT NOT NULL,
  idempotency_hash TEXT NOT NULL UNIQUE,
  created_at_ms INTEGER NOT NULL,
  reviewed_at_ms INTEGER,
  reason_code TEXT
);
CREATE INDEX IF NOT EXISTS idx_christmas_public_latest ON christmas_trees(status,created_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_christmas_public_popular ON christmas_trees(status,star_count DESC,created_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_christmas_pending ON christmas_trees(status,created_at_ms ASC);

CREATE TABLE IF NOT EXISTS christmas_stars (
  tree_id TEXT NOT NULL REFERENCES christmas_trees(id) ON DELETE CASCADE,
  voter_digest TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  PRIMARY KEY(tree_id,voter_digest)
);
CREATE INDEX IF NOT EXISTS idx_christmas_stars_created ON christmas_stars(created_at_ms);

CREATE TABLE IF NOT EXISTS christmas_tree_reports (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL REFERENCES christmas_trees(id) ON DELETE CASCADE,
  reason_code TEXT NOT NULL CHECK(reason_code IN ('personal_information','harmful_content','copyright','spam','other')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved','dismissed')),
  idempotency_hash TEXT NOT NULL UNIQUE,
  created_at_ms INTEGER NOT NULL,
  resolved_at_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_christmas_reports_status ON christmas_tree_reports(status,created_at_ms ASC);

CREATE TABLE IF NOT EXISTS christmas_moderation_actions (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_christmas_moderation_tree ON christmas_moderation_actions(tree_id,created_at_ms);

CREATE TABLE IF NOT EXISTS christmas_report_actions (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL,
  from_status TEXT NOT NULL,
  to_status TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_christmas_report_actions_report ON christmas_report_actions(report_id,created_at_ms);

CREATE TABLE IF NOT EXISTS christmas_privacy_requests (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL,
  request_type TEXT NOT NULL CHECK(request_type IN ('access','delete')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','completed','declined')),
  reference_hash TEXT NOT NULL UNIQUE,
  idempotency_hash TEXT NOT NULL UNIQUE,
  created_at_ms INTEGER NOT NULL,
  resolved_at_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_christmas_privacy_status ON christmas_privacy_requests(status,created_at_ms ASC);

CREATE TABLE IF NOT EXISTS christmas_privacy_request_actions (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES christmas_privacy_requests(id) ON DELETE CASCADE,
  tree_id TEXT NOT NULL,
  action TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  UNIQUE(request_id)
);
CREATE INDEX IF NOT EXISTS idx_christmas_privacy_actions_request ON christmas_privacy_request_actions(request_id);

CREATE TABLE IF NOT EXISTS christmas_admin_sessions (
  token_digest TEXT PRIMARY KEY,
  expires_at_ms INTEGER NOT NULL,
  created_at_ms INTEGER NOT NULL,
  revoked_at_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_christmas_admin_sessions_expiry ON christmas_admin_sessions(expires_at_ms);

CREATE TABLE IF NOT EXISTS christmas_rate_limits (
  key_digest TEXT PRIMARY KEY,
  operation TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0 CHECK(count >= 0),
  window_end_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_christmas_rate_limit_expiry ON christmas_rate_limits(window_end_ms);
