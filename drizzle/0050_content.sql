-- 콘텐츠 발행(인스타그램·페이스북 페이지·쓰레드). 새 표만 더하고, 계정 열쇠는 모두 암호화해 둔다.
CREATE TABLE IF NOT EXISTS ieum_social (
  owner TEXT NOT NULL,
  channel TEXT NOT NULL,
  state_hash TEXT,
  state_until INTEGER,
  client_box TEXT,
  token_box TEXT,
  account_id TEXT,
  account_name TEXT,
  connected_at INTEGER,
  refreshed_at INTEGER,
  expires_at INTEGER,
  problem TEXT,
  PRIMARY KEY (owner, channel)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ieum_content_rule (
  owner TEXT PRIMARY KEY NOT NULL,
  body TEXT NOT NULL,
  next_at INTEGER,
  problem TEXT,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ieum_content (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  owner TEXT NOT NULL,
  request_id TEXT NOT NULL,
  job_id INTEGER,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  cancelled_at INTEGER
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ieum_content_request ON ieum_content(owner, request_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ieum_post (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  owner TEXT NOT NULL,
  content_id INTEGER,
  author TEXT NOT NULL,
  status TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  texts TEXT NOT NULL,
  channels TEXT NOT NULL,
  ai_label INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  seen INTEGER,
  publish_at INTEGER,
  approved_by TEXT,
  approved_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ieum_post_content ON ieum_post(content_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ieum_post_owner ON ieum_post(owner, status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ieum_post_image (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  owner TEXT NOT NULL,
  post_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  file_id INTEGER,
  object_key TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  alt TEXT,
  public_key TEXT,
  public_until INTEGER
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ieum_post_image_post ON ieum_post_image(post_id, position);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ieum_post_image_public ON ieum_post_image(public_key);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ieum_post_target (
  post_id INTEGER NOT NULL,
  channel TEXT NOT NULL,
  owner TEXT NOT NULL,
  status TEXT NOT NULL,
  container TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL DEFAULT 0,
  lock_until INTEGER,
  remote_id TEXT,
  url TEXT,
  error TEXT,
  done_at INTEGER,
  reaction TEXT,
  reaction_at INTEGER,
  PRIMARY KEY (post_id, channel)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ieum_post_target_due ON ieum_post_target(status, next_at);
