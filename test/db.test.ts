import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import {
  consumeInvite, createInvite, createLoginToken, createSession, createSource, createUserIfAbsent,
  deleteExpiredAuth, deleteOrphanSeenChats, findSourceByToken, getSession, getUser, listSeenChats, listSources,
  recordSeenChat, rotateSource, setSourceDestination, setUserActive,
} from '../src/db';

beforeEach(resetDb);

describe('users and invites', () => {
  it('creates a user once and keeps the first role', async () => {
    expect(await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 1000)).toBe(true);
    expect(await createUserIfAbsent(env.DB, 42, 'Other', 'admin', 2000)).toBe(false);
    expect(await getUser(env.DB, 42)).toMatchObject({ userId: 42, firstName: 'Hung', role: 'user' });
  });

  it('consumes an invite only once', async () => {
    await createInvite(env.DB, 'ABC123', 1, 5000, 100);
    expect(await consumeInvite(env.DB, 'ABC123', 1000)).toBe(true);
    expect(await consumeInvite(env.DB, 'ABC123', 1000)).toBe(false);
  });

  it('rejects an expired invite', async () => {
    await createInvite(env.DB, 'OLD999', 1, 500, 100);
    expect(await consumeInvite(env.DB, 'OLD999', 1000)).toBe(false);
  });

  it('stops sending for a locked user', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await createSource(env.DB, { userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-100', threadId: null, createdAt: 0 });
    await setUserActive(env.DB, 42, 0);
    expect(await findSourceByToken(env.DB, 'h1')).toBeNull();
  });
});

describe('sources', () => {
  it('rejects a duplicate label for the same user', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await createSource(env.DB, { userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-100', threadId: null, createdAt: 0 });
    expect(await createSource(env.DB, { userId: 42, label: 'backup', tokenHash: 'h2', chatId: '-200', threadId: null, createdAt: 0 }))
      .toEqual({ ok: false, reason: 'duplicate' });
  });

  it('lists only the caller sources and rotates in place', async () => {
    await createUserIfAbsent(env.DB, 42, 'A', 'user', 0);
    await createUserIfAbsent(env.DB, 43, 'B', 'user', 0);
    await createSource(env.DB, { userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-100', threadId: 12, createdAt: 0 });
    await createSource(env.DB, { userId: 43, label: 'cv', tokenHash: 'h2', chatId: '43', threadId: null, createdAt: 0 });

    expect((await listSources(env.DB, 42)).map((s) => s.label)).toEqual(['backup']);
    expect(await rotateSource(env.DB, 42, 'backup', 'h9')).toBe(true);
    expect(await findSourceByToken(env.DB, 'h1')).toBeNull();
    expect(await findSourceByToken(env.DB, 'h9')).toMatchObject({ label: 'backup' });
  });

  it('binds an unrouted source to a destination later', async () => {
    await createUserIfAbsent(env.DB, 42, 'A', 'user', 0);
    await createSource(env.DB, { userId: 42, label: 'alerts', tokenHash: 'h3', chatId: null, threadId: null, createdAt: 0 });

    expect(await findSourceByToken(env.DB, 'h3')).toMatchObject({ label: 'alerts', chatId: null });
    expect(await setSourceDestination(env.DB, 42, 'alerts', '-100', 7)).toBe(true);
    expect(await findSourceByToken(env.DB, 'h3')).toMatchObject({ chatId: '-100', threadId: 7 });
  });
});

describe('seen chats', () => {
  it('keeps chats per user and upserts by chat and thread', async () => {
    await createUserIfAbsent(env.DB, 42, 'A', 'user', 0);
    await createUserIfAbsent(env.DB, 43, 'B', 'user', 0);

    await recordSeenChat(env.DB, 42, '-100', 0, 'Backup crew', 'supergroup', 10);
    await recordSeenChat(env.DB, 42, '-100', 0, 'Backup crew renamed', 'supergroup', 20);
    await recordSeenChat(env.DB, 43, '-200', 0, 'Other', 'group', 10);

    const chats = await listSeenChats(env.DB, 42);
    expect(chats).toHaveLength(1);
    expect(chats[0]).toMatchObject({ chatId: '-100', title: 'Backup crew renamed' });
  });
});

describe('seen chat cleanup', () => {
  it('deletes rows that belong to no user', async () => {
    await createUserIfAbsent(env.DB, 42, 'A', 'user', 0);
    await recordSeenChat(env.DB, 42, '-100', 0, 'Crew', 'group', 10);
    await env.DB.prepare("INSERT INTO seen_chats VALUES (999, '-100', 0, 'Crew', 'group', 10)").run();

    await deleteOrphanSeenChats(env.DB);

    expect(await listSeenChats(env.DB, 42)).toHaveLength(1);
    expect(await listSeenChats(env.DB, 999)).toHaveLength(0);
  });
});

describe('auth cleanup', () => {
  it('deletes expired login tokens and sessions', async () => {
    await createLoginToken(env.DB, 'old-token', 42, 500);
    await createLoginToken(env.DB, 'live-token', 42, 2000);
    await createSession(env.DB, 'old-session', 42, 500);
    await createSession(env.DB, 'live-session', 42, 2000);

    await deleteExpiredAuth(env.DB, 1000);

    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM login_tokens').first()).toEqual({ n: 1 });
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM sessions').first()).toEqual({ n: 1 });
    expect(await getSession(env.DB, 'old-session', 1000)).toBeNull();
    expect(await getSession(env.DB, 'live-session', 1000)).toBe(42);
  });
});
