import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleCommand, parseCommand } from '../src/commands';
import { createInvite, createUserIfAbsent, consumeLoginToken, getUser, setUserActive } from '../src/db';
import type { TelegramMessage } from '../src/types';
import { resetDb } from './helpers';

const ORIGIN = 'http://example.com';

beforeEach(async () => {
  await resetDb();
  vi.stubGlobal('fetch', async () => Response.json({ ok: true, result: { username: 'TeletifyBot' } }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function message(overrides: Partial<TelegramMessage> = {}): TelegramMessage {
  return {
    messageId: 1,
    chatId: '987',
    chatType: 'private',
    chatTitle: null,
    threadId: null,
    fromId: 42,
    fromFirstName: 'Hung',
    text: '/help',
    ...overrides,
  };
}

describe('parseCommand', () => {
  it('splits the command and its arguments', () => {
    expect(parseCommand('/start ABC12345')).toEqual({ name: '/start', args: ['ABC12345'] });
  });

  it('strips the bot mention and rejects plain text', () => {
    expect(parseCommand('/start@TeletifyBot ABC12345')).toEqual({ name: '/start', args: ['ABC12345'] });
    expect(parseCommand('hello')).toBeNull();
  });
});

describe('accounts and invites', () => {
  it('bootstraps the admin on first contact', async () => {
    const result = await handleCommand(env, message({ fromId: 100, fromFirstName: 'Admin' }), 1000, ORIGIN);

    expect(await getUser(env.DB, 100)).toMatchObject({ role: 'admin', firstName: 'Admin' });
    expect(result.replies[0].text).toContain('/route here');
  });

  it('lets the admin create an invite with defaults', async () => {
    await createUserIfAbsent(env.DB, 100, 'Admin', 'admin', 0);

    const result = await handleCommand(env, message({ fromId: 100, text: '/invite' }), 1000, ORIGIN);

    expect(result.replies[0].text).toMatch(/^Invite code [A-Z0-9]{8}, 1 use, expires in 7 days\.\nGuide: http:\/\/example\.com\/guide\?bot=TeletifyBot&code=[A-Z0-9]{8}$/);
    expect(result.replies[0].copy).toMatch(/^http:\/\/example\.com\/guide\?bot=TeletifyBot&code=[A-Z0-9]{8}$/);
    expect(await env.DB.prepare('SELECT uses_left, expires_at, created_by FROM invites').first())
      .toEqual({ uses_left: 1, expires_at: 1000 + 7 * 86_400_000, created_by: 100 });
  });

  it('uses the requested uses and days', async () => {
    await createUserIfAbsent(env.DB, 100, 'Admin', 'admin', 0);

    const result = await handleCommand(env, message({ fromId: 100, text: '/invite 2 3' }), 1000, ORIGIN);

    expect(result.replies[0].text).toMatch(/^Invite code [A-Z0-9]{8}, 2 uses, expires in 3 days\.\nGuide: http:\/\/example\.com\/guide\?bot=TeletifyBot&code=[A-Z0-9]{8}$/);
    expect(await env.DB.prepare('SELECT uses_left, expires_at FROM invites').first())
      .toEqual({ uses_left: 2, expires_at: 1000 + 3 * 86_400_000 });
  });

  it('rejects a non-admin invite', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);

    const result = await handleCommand(env, message({ text: '/invite' }), 1000, ORIGIN);

    expect(result.replies[0].text).toBe('Admin only.');
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM invites').first()).toEqual({ n: 0 });
  });

  it('rejects an invite from a locked admin', async () => {
    await createUserIfAbsent(env.DB, 100, 'Admin', 'admin', 0);
    await setUserActive(env.DB, 100, 0);

    const result = await handleCommand(env, message({ fromId: 100, text: '/invite' }), 1000, ORIGIN);

    expect(result.replies[0].text).toBe('Admin only.');
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM invites').first()).toEqual({ n: 0 });
  });

  it('sends a group invite code to the admin DM and deletes the command', async () => {
    await createUserIfAbsent(env.DB, 100, 'Admin', 'admin', 0);

    const result = await handleCommand(
      env,
      message({ fromId: 100, chatId: '-1001', chatType: 'group', text: '/invite' }),
      1000,
      ORIGIN,
    );

    expect(result.deleteCommand).toBe(true);
    expect(result.replies[0].chatId).toBe('100');
    expect(result.replies[0].threadId).toBeNull();
    expect(result.replies[0].text).toMatch(/^Invite code [A-Z0-9]{8}, 1 use, expires in 7 days\.\nGuide: http:\/\/example\.com\/guide\?bot=TeletifyBot&code=[A-Z0-9]{8}$/);
    expect(result.replies[0].copy).toMatch(/^http:\/\/example\.com\/guide\?bot=TeletifyBot&code=[A-Z0-9]{8}$/);
  });

  it('redeems a code once and rejects reuse', async () => {
    await createInvite(env.DB, 'ABC12345', 1, 5000, 100);

    const first = await handleCommand(env, message({ text: '/start ABC12345' }), 1000, ORIGIN);
    expect(first.replies[0].text).toBe('Activated. Create a source with /route here <label>.');
    expect(await getUser(env.DB, 42)).toMatchObject({ role: 'user', firstName: 'Hung' });

    const again = await handleCommand(env, message({ text: '/start ABC12345' }), 2000, ORIGIN);
    expect(again.replies[0].text).toBe('Already activated.');

    const other = await handleCommand(env, message({ fromId: 43, text: '/start ABC12345' }), 2000, ORIGIN);
    expect(other.replies[0].text).toBe('Code not usable.');
    expect(await getUser(env.DB, 43)).toBeNull();
  });

  it('does not redeem a code in a group', async () => {
    await createInvite(env.DB, 'ABC12345', 1, 5000, 100);

    const result = await handleCommand(
      env,
      message({ chatId: '-1001', chatType: 'supergroup', text: '/start ABC12345' }),
      1000,
      ORIGIN,
    );

    expect(result.replies[0].text).toBe('Send /start <code> to me in a private chat.');
    expect(result.deleteCommand).toBe(true);
    expect(await getUser(env.DB, 42)).toBeNull();
    expect(await env.DB.prepare('SELECT uses_left FROM invites').first()).toEqual({ uses_left: 1 });
  });

  it('rejects expired codes', async () => {
    await createInvite(env.DB, 'OLD99999', 1, 500, 100);

    const result = await handleCommand(env, message({ text: '/start OLD99999' }), 1000, ORIGIN);

    expect(result.replies[0].text).toBe('Code not usable.');
    expect(await getUser(env.DB, 42)).toBeNull();
  });

  it('answers unknown commands and plain text', async () => {
    const unknown = await handleCommand(env, message({ text: '/bogus' }), 1000, ORIGIN);
    expect(unknown.replies[0].text).toBe('Unknown command. Type /help for the list.');

    const plain = await handleCommand(env, message({ text: 'hello' }), 1000, ORIGIN);
    expect(plain.replies[0].text).toBe('Unknown command. Type /help for the list.');
  });

  it('stays silent for plain text and unknown commands in a group', async () => {
    const plain = await handleCommand(
      env,
      message({ chatId: '-1001', chatType: 'group', text: 'hello' }),
      1000,
      ORIGIN,
    );
    const unknown = await handleCommand(
      env,
      message({ chatId: '-1001', chatType: 'group', text: '/bogus' }),
      1000,
      ORIGIN,
    );

    expect(plain).toEqual({ replies: [], deleteCommand: false });
    expect(unknown).toEqual({ replies: [], deleteCommand: false });
  });

  it('issues a one-time login link', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);

    const result = await handleCommand(env, message({ text: '/login' }), 1000, ORIGIN);
    const match = result.replies[0].text.match(/^Login link: http:\/\/example\.com\/login\?t=([a-f0-9]{32})\nExpires in 5 minutes\.$/);

    expect(match).not.toBeNull();
    expect(result.replies[0].copy).toBe(`http://example.com/login?t=${match![1]}`);
    expect(await consumeLoginToken(env.DB, match![1], 1000)).toBe(42);
  });

  it('sends the login link to the sender DM in a group', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);

    const result = await handleCommand(
      env,
      message({ chatId: '-1001', chatType: 'group', text: '/login' }),
      1000,
      ORIGIN,
    );

    expect(result.deleteCommand).toBe(true);
    expect(result.replies[0].chatId).toBe('42');
    expect(result.replies[0].text).toMatch(/^Login link: /);
    const match = result.replies[0].text.match(/login\?t=([a-f0-9]{32})/);
    expect(result.replies[0].copy).toBe(`http://example.com/login?t=${match![1]}`);
  });
});
