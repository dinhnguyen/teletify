import type { Role, SeenChat, Source, User } from './types';

interface UserRow {
  user_id: number;
  role: string;
  active: number;
  first_name: string;
  joined_at: number;
}

interface SourceRow {
  id: number;
  user_id: number;
  label: string;
  token_hash: string;
  chat_id: string | null;
  thread_id: number | null;
  created_at: number;
  last_at: number | null;
  last_ok: number | null;
  last_code: number | null;
  last_error: string | null;
}

interface SeenChatRow {
  chat_id: string;
  thread_id: number;
  title: string | null;
  type: string;
}

function toUser(row: UserRow): User {
  return {
    userId: row.user_id,
    role: row.role as Role,
    active: row.active,
    firstName: row.first_name,
    joinedAt: row.joined_at,
  };
}

function toSource(row: SourceRow): Source {
  return {
    id: row.id,
    userId: row.user_id,
    label: row.label,
    tokenHash: row.token_hash,
    chatId: row.chat_id,
    threadId: row.thread_id,
    createdAt: row.created_at,
    lastAt: row.last_at,
    lastOk: row.last_ok,
    lastCode: row.last_code,
    lastError: row.last_error,
  };
}

function toSeenChat(row: SeenChatRow): SeenChat {
  return {
    chatId: row.chat_id,
    threadId: row.thread_id,
    title: row.title,
    type: row.type,
  };
}

export async function getUser(db: D1Database, userId: number): Promise<User | null> {
  const row = await db.prepare('SELECT * FROM users WHERE user_id = ?').bind(userId).first<UserRow>();
  return row ? toUser(row) : null;
}

export async function createUserIfAbsent(
  db: D1Database,
  userId: number,
  firstName: string,
  role: Role,
  now: number,
): Promise<boolean> {
  const result = await db
    .prepare('INSERT OR IGNORE INTO users (user_id, first_name, role, joined_at) VALUES (?, ?, ?, ?)')
    .bind(userId, firstName, role, now)
    .run();
  return result.meta.changes === 1;
}

export async function setUserActive(db: D1Database, userId: number, active: 0 | 1): Promise<void> {
  await db.prepare('UPDATE users SET active = ? WHERE user_id = ?').bind(active, userId).run();
}

export async function listUsers(db: D1Database): Promise<User[]> {
  const { results } = await db
    .prepare('SELECT * FROM users ORDER BY role, first_name')
    .all<UserRow>();
  return results.map(toUser);
}

export async function createInvite(
  db: D1Database,
  code: string,
  uses: number,
  expiresAt: number | null,
  createdBy: number,
): Promise<void> {
  await db
    .prepare('INSERT INTO invites (code, uses_left, expires_at, created_by) VALUES (?, ?, ?, ?)')
    .bind(code, uses, expiresAt, createdBy)
    .run();
}

export async function consumeInvite(db: D1Database, code: string, now: number): Promise<boolean> {
  const result = await db
    .prepare(
      'UPDATE invites SET uses_left = uses_left - 1 WHERE code = ? AND uses_left > 0 AND (expires_at IS NULL OR expires_at > ?)',
    )
    .bind(code, now)
    .run();
  return result.meta.changes === 1;
}

export async function createSource(
  db: D1Database,
  s: {
    userId: number;
    label: string;
    tokenHash: string;
    chatId: string | null;
    threadId: number | null;
    createdAt: number;
  },
): Promise<{ ok: true; id: number } | { ok: false; reason: 'duplicate' }> {
  try {
    const result = await db
      .prepare(
        'INSERT INTO sources (user_id, label, token_hash, chat_id, thread_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(s.userId, s.label, s.tokenHash, s.chatId, s.threadId, s.createdAt)
      .run();
    return { ok: true, id: result.meta.last_row_id };
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed')) {
      return { ok: false, reason: 'duplicate' };
    }
    throw error;
  }
}

export async function getSourceByLabel(
  db: D1Database,
  userId: number,
  label: string,
): Promise<Source | null> {
  const row = await db
    .prepare('SELECT * FROM sources WHERE user_id = ? AND label = ?')
    .bind(userId, label)
    .first<SourceRow>();
  return row ? toSource(row) : null;
}

export async function setSourceDestination(
  db: D1Database,
  userId: number,
  label: string,
  chatId: string | null,
  threadId: number | null,
): Promise<boolean> {
  const result = await db
    .prepare('UPDATE sources SET chat_id = ?, thread_id = ? WHERE user_id = ? AND label = ?')
    .bind(chatId, threadId, userId, label)
    .run();
  return result.meta.changes === 1;
}

export async function findSourceByToken(
  db: D1Database,
  tokenHash: string,
): Promise<(Source & { firstName: string }) | null> {
  const row = await db
    .prepare(
      'SELECT s.*, u.first_name FROM sources s JOIN users u ON u.user_id = s.user_id WHERE s.token_hash = ? AND u.active = 1',
    )
    .bind(tokenHash)
    .first<SourceRow & { first_name: string }>();
  return row ? { ...toSource(row), firstName: row.first_name } : null;
}

export async function listSources(db: D1Database, userId: number): Promise<Source[]> {
  const { results } = await db
    .prepare('SELECT * FROM sources WHERE user_id = ? ORDER BY label')
    .bind(userId)
    .all<SourceRow>();
  return results.map(toSource);
}

export async function deleteSource(db: D1Database, userId: number, label: string): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM sources WHERE user_id = ? AND label = ?')
    .bind(userId, label)
    .run();
  return result.meta.changes === 1;
}

export async function rotateSource(
  db: D1Database,
  userId: number,
  label: string,
  tokenHash: string,
): Promise<boolean> {
  const result = await db
    .prepare('UPDATE sources SET token_hash = ? WHERE user_id = ? AND label = ?')
    .bind(tokenHash, userId, label)
    .run();
  return result.meta.changes === 1;
}

export async function restoreTokenHash(db: D1Database, current: string, previous: string): Promise<void> {
  await db.prepare('UPDATE sources SET token_hash = ? WHERE token_hash = ?').bind(previous, current).run();
}

export async function recordSeenChat(
  db: D1Database,
  userId: number,
  chatId: string,
  threadId: number,
  title: string | null,
  type: string,
  now: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO seen_chats (user_id, chat_id, thread_id, title, type, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6
       WHERE EXISTS (SELECT 1 FROM users WHERE user_id = ?1 AND active = 1)
       ON CONFLICT (user_id, chat_id, thread_id) DO UPDATE SET
         title = excluded.title, type = excluded.type, updated_at = excluded.updated_at`,
    )
    .bind(userId, chatId, threadId, title, type, now)
    .run();
}

export async function lastSeenAt(db: D1Database, userId: number, chatId: string): Promise<number | null> {
  const row = await db
    .prepare('SELECT MAX(updated_at) AS at FROM seen_chats WHERE user_id = ? AND chat_id = ?')
    .bind(userId, chatId)
    .first<{ at: number | null }>();
  return row?.at ?? null;
}

export async function deleteOrphanSeenChats(db: D1Database): Promise<void> {
  await db.prepare('DELETE FROM seen_chats WHERE user_id NOT IN (SELECT user_id FROM users)').run();
}

export async function listSeenChats(db: D1Database, userId: number): Promise<SeenChat[]> {
  const { results } = await db
    .prepare('SELECT chat_id, thread_id, title, type FROM seen_chats WHERE user_id = ? ORDER BY updated_at DESC')
    .bind(userId)
    .all<SeenChatRow>();
  return results.map(toSeenChat);
}

export async function updateStatus(
  db: D1Database,
  tokenHash: string,
  r: { at: number; ok: 0 | 1; code: number; error: string | null },
): Promise<void> {
  await db
    .prepare('UPDATE sources SET last_at = ?, last_ok = ?, last_code = ?, last_error = ? WHERE token_hash = ?')
    .bind(r.at, r.ok, r.code, r.error, tokenHash)
    .run();
}

export async function createLoginToken(
  db: D1Database,
  id: string,
  userId: number,
  expiresAt: number,
): Promise<void> {
  await db
    .prepare('INSERT INTO login_tokens (id, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(id, userId, expiresAt)
    .run();
}

export async function consumeLoginToken(
  db: D1Database,
  id: string,
  now: number,
): Promise<number | null> {
  const row = await db
    .prepare('DELETE FROM login_tokens WHERE id = ? AND expires_at > ? RETURNING user_id')
    .bind(id, now)
    .first<{ user_id: number }>();
  return row ? row.user_id : null;
}

export async function createSession(
  db: D1Database,
  id: string,
  userId: number,
  expiresAt: number,
): Promise<void> {
  await db
    .prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(id, userId, expiresAt)
    .run();
}

export async function getSession(db: D1Database, id: string, now: number): Promise<number | null> {
  const row = await db
    .prepare('SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?')
    .bind(id, now)
    .first<{ user_id: number }>();
  return row ? row.user_id : null;
}

export async function deleteSession(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE id = ?').bind(id).run();
}

export async function deleteExpiredAuth(db: D1Database, now: number): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM login_tokens WHERE expires_at <= ?').bind(now),
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
  ]);
}
