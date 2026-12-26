import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashToken } from '../src/auth';
import { handleCommand } from '../src/commands';
import {
  createSource, createUserIfAbsent, findSourceByToken, getSourceByLabel, recordSeenChat,
  setUserActive,
} from '../src/db';
import type { TelegramMessage } from '../src/types';
import { resetDb } from './helpers';

const ORIGIN = 'http://example.com';
const TOKEN_RE = /^Source (\w+) created\.\nToken: (src_[A-Za-z0-9]{32})\nShown only once\.$/;

const NOW = 1_000_000_000;
const ACCESS_ERROR = 'The bot must be in that chat and you must be able to post there. For a group, send /id there first, then try again.';

let chat: { status: number; body: unknown };
let member: { status: number; body: unknown };

beforeEach(async () => {
  await resetDb();
  chat = { status: 200, body: { ok: true, result: { type: 'supergroup' } } };
  member = { status: 200, body: { ok: true, result: { status: 'member' } } };
  vi.stubGlobal('fetch', async (input: unknown) => {
    const next = String(input).endsWith('/getChat') ? chat : member;
    return Response.json(next.body, { status: next.status });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function message(overrides: Partial<TelegramMessage> = {}): TelegramMessage {
  return {
    messageId: 1,
    chatId: '42',
    chatType: 'private',
    chatTitle: null,
    threadId: null,
    fromId: 42,
    fromFirstName: 'Hung',
    text: '/route here backup',
    ...overrides,
  };
}

async function activeUser(userId = 42): Promise<void> {
  await createUserIfAbsent(env.DB, userId, 'Hung', 'user', 0);
}

describe('/route here', () => {
  it('sends the token to DM in a group and stores the group destination', async () => {
    await activeUser();

    const result = await handleCommand(
      env,
      message({ chatId: '-1001', chatType: 'supergroup', threadId: 7, text: '/route here backup' }),
      1000,
      ORIGIN,
    );

    expect(result.deleteCommand).toBe(true);
    expect(result.replies).toHaveLength(2);
    expect(result.replies[0].chatId).toBe('42');
    expect(result.replies[0].threadId).toBeNull();
    expect(result.replies[1]).toEqual({
      chatId: '-1001',
      threadId: 7,
      text: 'Hung, source backup created. Check your private chat with the bot for its token.',
    });

    const match = result.replies[0].text.match(TOKEN_RE);
    expect(match).not.toBeNull();
    expect(match![1]).toBe('backup');
    expect(result.replies[0].copy).toBe(match![2]);

    const source = await getSourceByLabel(env.DB, 42, 'backup');
    expect(source).toMatchObject({ chatId: '-1001', threadId: 7 });
    expect(source!.tokenHash).toBe(await hashToken(match![2]));
  });

  it('replies in place in a private chat', async () => {
    await activeUser();

    const result = await handleCommand(env, message(), 1000, ORIGIN);

    expect(result.deleteCommand).toBe(false);
    expect(result.replies[0].chatId).toBe('42');
    expect(result.replies[0].threadId).toBeNull();
    expect((await getSourceByLabel(env.DB, 42, 'backup'))!.chatId).toBe('42');
  });

  it('binds an unrouted source without issuing a token', async () => {
    await activeUser();
    await createSource(env.DB, {
      userId: 42, label: 'alerts', tokenHash: 'h3', chatId: null, threadId: null, createdAt: 0,
    });

    const result = await handleCommand(env, message({ text: '/route here alerts' }), 1000, ORIGIN);

    expect(result.replies[0].text).toBe('alerts now sends here.');
    expect(result.deleteCommand).toBe(false);
    const source = await getSourceByLabel(env.DB, 42, 'alerts');
    expect(source).toMatchObject({ chatId: '42', threadId: null, tokenHash: 'h3' });
  });

  it('rejects a duplicate routed label', async () => {
    await activeUser();
    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-1', threadId: null, createdAt: 0,
    });

    const result = await handleCommand(env, message(), 1000, ORIGIN);

    expect(result.replies[0].text).toBe('Label backup already exists.');
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM sources').first()).toEqual({ n: 1 });
  });

  it('rejects an invalid label', async () => {
    await activeUser();

    const result = await handleCommand(env, message({ text: '/route here bad!' }), 1000, ORIGIN);

    expect(result.replies[0].text)
      .toBe('Labels may contain letters, digits, underscore and hyphen, up to 32 characters.');
  });
});

describe('/route set', () => {
  it('rejects a malformed destination', async () => {
    await activeUser();

    const badChat = await handleCommand(env, message({ text: '/route set backup nope' }), 1000, ORIGIN);
    expect(badChat.replies[0].text)
      .toBe('Destination must look like -1001234567890 or -1001234567890:7.');

    const badThread = await handleCommand(env, message({ text: '/route set backup -100:abc' }), 1000, ORIGIN);
    expect(badThread.replies[0].text)
      .toBe('Destination must look like -1001234567890 or -1001234567890:7.');
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toBeNull();
  });

  it('rejects commands with a missing label instead of throwing', async () => {
    await activeUser();
    const labelError = 'Labels may contain letters, digits, underscore and hyphen, up to 32 characters.';

    const here = await handleCommand(env, message({ text: '/route here' }), 1000, ORIGIN);
    const set = await handleCommand(env, message({ text: '/route set' }), 1000, ORIGIN);
    const del = await handleCommand(env, message({ text: '/route del' }), 1000, ORIGIN);
    const rotate = await handleCommand(env, message({ text: '/route rotate' }), 1000, ORIGIN);

    expect(here.replies[0].text).toBe(labelError);
    expect(set.replies[0].text).toBe(labelError);
    expect(del.replies[0].text).toBe(labelError);
    expect(rotate.replies[0].text).toBe(labelError);
  });

  it('rejects a topic on the caller own DM and normalizes topic 0', async () => {
    await activeUser();

    const dmTopic = await handleCommand(env, message({ text: '/route set backup 42:7' }), 1000, ORIGIN);
    expect(dmTopic.replies[0].text).toBe('A topic id is only valid for a group chat.');
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toBeNull();

    const zeroTopic = await handleCommand(env, message({ text: '/route set backup -100:0' }), 1000, ORIGIN);
    expect(zeroTopic.replies[0].text).toMatch(TOKEN_RE);
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toMatchObject({ chatId: '-100', threadId: null });
  });

  it('creates a source at the destination with a token', async () => {
    await activeUser();

    const result = await handleCommand(env, message({ text: '/route set backup -100:9' }), 1000, ORIGIN);

    expect(result.replies[0].text).toMatch(TOKEN_RE);
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toMatchObject({ chatId: '-100', threadId: 9 });
  });

  it('moves an existing source and keeps its token', async () => {
    await activeUser();
    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-100', threadId: null, createdAt: 0,
    });

    const result = await handleCommand(env, message({ text: '/route set backup -200:9' }), 1000, ORIGIN);

    expect(result.replies[0].text).toBe('backup now sends to -200:9.');
    expect(await getSourceByLabel(env.DB, 42, 'backup'))
      .toMatchObject({ chatId: '-200', threadId: 9, tokenHash: 'h1' });
  });

  it('rejects another user private chat as the destination', async () => {
    await activeUser();

    const result = await handleCommand(env, message({ text: '/route set backup 43' }), 1000, ORIGIN);

    expect(result.replies[0].text).toBe('You can only route to your own DM or to a group chat.');
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toBeNull();
  });

  it.each([
    ['a user who left', 'supergroup', { status: 'left' }],
    ['a banned user', 'supergroup', { status: 'kicked' }],
    ['a restricted user outside the group', 'supergroup', { status: 'restricted', is_member: false, can_send_messages: true }],
    ['a muted member', 'supergroup', { status: 'restricted', is_member: true, can_send_messages: false }],
    ['a channel subscriber', 'channel', { status: 'member' }],
    ['a channel admin without post rights', 'channel', { status: 'administrator', can_post_messages: false }],
  ])('rejects %s', async (_name, type, result) => {
    await activeUser();
    await recordSeenChat(env.DB, 42, '-100', 0, 'Crew', type, NOW);
    chat = { status: 200, body: { ok: true, result: { type } } };
    member = { status: 200, body: { ok: true, result } };

    const res = await handleCommand(env, message({ text: '/route set backup -100' }), NOW, ORIGIN);

    expect(res.replies[0].text).toBe(ACCESS_ERROR);
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toBeNull();
  });

  it.each([
    ['a group admin', 'group', { status: 'administrator' }],
    ['a restricted member who can write', 'supergroup', { status: 'restricted', is_member: true, can_send_messages: true }],
    ['a channel owner', 'channel', { status: 'creator' }],
    ['a channel admin with post rights', 'channel', { status: 'administrator', can_post_messages: true }],
  ])('accepts %s', async (_name, type, result) => {
    await activeUser();
    chat = { status: 200, body: { ok: true, result: { type } } };
    member = { status: 200, body: { ok: true, result } };

    const res = await handleCommand(env, message({ text: '/route set backup -100' }), NOW, ORIGIN);

    expect(res.replies[0].text).toMatch(TOKEN_RE);
  });

  it('rejects a member of a group where only admins can write', async () => {
    await activeUser();
    chat = { status: 200, body: { ok: true, result: { type: 'supergroup', permissions: { can_send_messages: false } } } };

    const res = await handleCommand(env, message({ text: '/route set backup -100' }), NOW, ORIGIN);

    expect(res.replies[0].text).toBe(ACCESS_ERROR);
  });

  it('accepts only recent activity when the member list is hidden', async () => {
    await activeUser();
    member = { status: 400, body: { ok: false, description: 'Bad Request: member list is inaccessible' } };
    const set = () => handleCommand(env, message({ text: '/route set backup -100' }), NOW, ORIGIN);

    expect((await set()).replies[0].text).toBe(ACCESS_ERROR);

    await recordSeenChat(env.DB, 42, '-100', 0, 'Crew', 'supergroup', NOW - 8 * 86_400_000);
    expect((await set()).replies[0].text).toBe(ACCESS_ERROR);

    await recordSeenChat(env.DB, 42, '-100', 0, 'Crew', 'supergroup', NOW - 6 * 86_400_000);
    expect((await set()).replies[0].text).toMatch(TOKEN_RE);
  });

  it.each([429, 500])('rejects on a temporary %i even after recent activity', async (status) => {
    await activeUser();
    await recordSeenChat(env.DB, 42, '-100', 0, 'Crew', 'supergroup', NOW);
    member = { status, body: { ok: false, description: 'Try later' } };

    const res = await handleCommand(env, message({ text: '/route set backup -100' }), NOW, ORIGIN);

    expect(res.replies[0].text).toBe(ACCESS_ERROR);
  });

  it('allows the caller own DM as the destination', async () => {
    await activeUser();

    const result = await handleCommand(env, message({ text: '/route set backup 42' }), 1000, ORIGIN);

    expect(result.replies[0].text).toMatch(TOKEN_RE);
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toMatchObject({ chatId: '42' });
  });
});

describe('/route list', () => {
  it('lists only the caller sources and marks unrouted ones', async () => {
    await activeUser(42);
    await activeUser(43);
    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-100', threadId: 7, createdAt: 0,
    });
    await createSource(env.DB, {
      userId: 42, label: 'alerts', tokenHash: 'h2', chatId: null, threadId: null, createdAt: 0,
    });
    await createSource(env.DB, {
      userId: 43, label: 'cv', tokenHash: 'h3', chatId: '43', threadId: null, createdAt: 0,
    });

    const result = await handleCommand(env, message({ text: '/route list' }), 1000, ORIGIN);

    expect(result.replies[0].text).toBe('alerts -> not routed\nbackup -> -100:7');
    expect(result.replies[0].text).not.toContain('cv');
  });

  it('reports an empty list', async () => {
    await activeUser();

    const result = await handleCommand(env, message({ text: '/route list' }), 1000, ORIGIN);

    expect(result.replies[0].text).toBe('No sources yet.');
  });
});

describe('/id, /route del, /route rotate', () => {
  it('shows the chat id and topic', async () => {
    await activeUser();

    const noTopic = await handleCommand(env, message({ text: '/id' }), 1000, ORIGIN);
    expect(noTopic.replies[0].text).toBe('Chat id: 42, topic: none.');

    const topic = await handleCommand(env, message({ text: '/id', chatId: '-100', threadId: 7 }), 1000, ORIGIN);
    expect(topic.replies[0].text).toBe('Chat id: -100, topic: 7.');
  });

  it('deletes a source and revokes its token', async () => {
    await activeUser();
    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-100', threadId: null, createdAt: 0,
    });

    const result = await handleCommand(env, message({ text: '/route del backup' }), 1000, ORIGIN);
    expect(result.replies[0].text).toBe('Deleted backup.');
    expect(await findSourceByToken(env.DB, 'h1')).toBeNull();

    const again = await handleCommand(env, message({ text: '/route del backup' }), 1000, ORIGIN);
    expect(again.replies[0].text).toBe('No source backup.');
  });

  it('rotates a token and invalidates the old hash', async () => {
    await activeUser();
    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-100', threadId: null, createdAt: 0,
    });

    const result = await handleCommand(env, message({ text: '/route rotate backup' }), 1000, ORIGIN);

    const match = result.replies[0].text.match(/^New token created for backup\.\nToken: (src_[A-Za-z0-9]{32})\nShown only once\.$/);
    expect(match).not.toBeNull();
    expect(await findSourceByToken(env.DB, 'h1')).toBeNull();
    expect(await findSourceByToken(env.DB, await hashToken(match![1]))).toMatchObject({ label: 'backup' });

    const missing = await handleCommand(env, message({ text: '/route rotate nope' }), 1000, ORIGIN);
    expect(missing.replies[0].text).toBe('No source nope.');
  });

  it('notifies the group when a rotated token is sent to DM', async () => {
    await activeUser();
    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-1001', threadId: 7, createdAt: 0,
    });

    const result = await handleCommand(
      env,
      message({ chatId: '-1001', chatType: 'supergroup', threadId: 7, text: '/route rotate backup' }),
      1000,
      ORIGIN,
    );

    expect(result.deleteCommand).toBe(true);
    expect(result.replies).toHaveLength(2);
    expect(result.replies[0].chatId).toBe('42');
    expect(result.replies[0].copy).toMatch(/^src_[A-Za-z0-9]{32}$/);
    expect(result.replies[1]).toEqual({
      chatId: '-1001',
      threadId: 7,
      text: 'Hung, new token for backup created. Check your private chat with the bot.',
    });
  });
});

describe('activation gate', () => {
  it('rejects missing and inactive users before validating the label', async () => {
    const missing = await handleCommand(env, message({ text: '/route here bad!' }), 1000, ORIGIN);
    expect(missing.replies[0].text).toBe('Not activated. Use /start <code>.');

    await activeUser();
    await setUserActive(env.DB, 42, 0);
    const inactive = await handleCommand(env, message({ text: '/route here bad!' }), 1000, ORIGIN);
    expect(inactive.replies[0].text).toBe('Not activated. Use /start <code>.');
  });

  it('marks group route commands for deletion without issuing tokens in the group', async () => {
    await activeUser();

    const result = await handleCommand(
      env,
      message({ chatId: '-1001', chatType: 'group', text: '/route list' }),
      1000,
      ORIGIN,
    );

    expect(result.deleteCommand).toBe(true);
    expect(result.replies[0].chatId).toBe('-1001');
  });
});
