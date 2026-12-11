CREATE TABLE users (
  user_id    INTEGER PRIMARY KEY,
  role       TEXT NOT NULL DEFAULT 'user',
  active     INTEGER NOT NULL DEFAULT 1,
  first_name TEXT NOT NULL,
  joined_at  INTEGER NOT NULL
);

CREATE TABLE invites (
  code       TEXT PRIMARY KEY,
  uses_left  INTEGER NOT NULL,
  expires_at INTEGER,
  created_by INTEGER NOT NULL
);

CREATE TABLE sources (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(user_id),
  label       TEXT NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  chat_id     TEXT,
  thread_id   INTEGER,
  created_at  INTEGER NOT NULL,
  last_at     INTEGER,
  last_ok     INTEGER,
  last_code   INTEGER,
  last_error  TEXT,
  UNIQUE (user_id, label)
);

CREATE TABLE seen_chats (
  user_id    INTEGER NOT NULL,
  chat_id    TEXT NOT NULL,
  thread_id  INTEGER NOT NULL DEFAULT 0,
  title      TEXT,
  type       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, chat_id, thread_id)
);

CREATE TABLE login_tokens (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
