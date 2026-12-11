import { env, SELF } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInvite, createUserIfAbsent, getUser, listSeenChats } from '../src/db';
import type { Env } from '../src/types';
import { parseCallback, parseMessage } from '../src/update';
import { handleWebhook } from '../src/webhook';
import { resetDb } from './helpers';

let calls: Array<{ url: string; payload: Record<string, unknown> }> = [];

beforeEach(async () => {
  await resetDb();
  calls = [];
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), payload: JSON.parse(String(init?.body ?? '{}')) });
    return Response.json({ ok: true, result: { message_id: 1 } });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function update(overrides: Record<string, unknown> = {}): unknown {
  return {
    update_id: 1,
    message: {
      message_id: 10,
      from: { id: 42, first_name: 'Hung' },
      chat: { id: 42, type: 'private' },
      date: 1,
      text: '/start ABC12345',
      ...overrides,
    },
  };
}

function callbackUpdate(data = 'delete'): unknown {
  return {
    update_id: 2,
    callback_query: {
      id: 'cb1',
      from: { id: 42, first_name: 'Hung' },
      message: { message_id: 55, chat: { id: 42, type: 'private' }, date: 1 },
      data,
    },
  };
}

function post(body: unknown, secret: string | null = 'test-secret'): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (secret !== null) headers['X-Telegram-Bot-Api-Secret-Token'] = secret;
  return SELF.fetch('http://example.com/webhook', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

describe('parseMessage', () => {
  it('maps a Telegram message and rejects malformed updates', () => {
    expect(parseMessage(update())).toMatchObject({
      messageId: 10, chatId: '42', chatType: 'private', fromId: 42, fromFirstName: 'Hung',
    });
    expect(parseMessage({})).toBeNull();
    expect(parseMessage({ message: { message_id: 10 } })).toBeNull();

    expect(parseCallback(callbackUpdate())).toEqual({
      id: 'cb1', chatId: '42', messageId: 55, data: 'delete',
    });
    expect(parseCallback(update())).toBeNull();
  });
});

describe('webhook secret', () => {
  it('rejects a missing secret before parsing', async () => {
    const res = await post(update(), null);

    expect(res.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('rejects malformed JSON without a secret before parsing', async () => {
    const res = await SELF.fetch('http://example.com/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    });

    expect(res.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('rejects a wrong secret', async () => {
    const res = await post(update(), 'wrong');

    expect(res.status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});

describe('webhook handling', () => {
  it('runs a command and sends its reply', async () => {
    await createInvite(env.DB, 'ABC12345', 1, 9_999_999_999_999, 100);

    const res = await post(update());

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.telegram.org/bottest-token/sendMessage');
    expect(calls[0].payload).toEqual({
      chat_id: '42', text: 'Activated. Create a source with /route here <label>.',
    });
    expect(await getUser(env.DB, 42)).toMatchObject({ role: 'user' });
    expect(await listSeenChats(env.DB, 42)).toEqual([
      { chatId: '42', threadId: 0, title: null, type: 'private' },
    ]);
  });

  it('sends a group token to DM and deletes the command', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);

    const res = await post(update({
      chat: { id: -1001, type: 'supergroup', title: 'Crew' },
      message_thread_id: 7,
      text: '/route here backup',
    }));

    expect(res.status).toBe(200);

    const sent = calls.filter((c) => c.url.endsWith('/sendMessage'));
    expect(sent).toHaveLength(2);
    expect(sent[1].payload).toEqual({
      chat_id: '-1001',
      message_thread_id: 7,
      text: 'Hung, source backup created. Check your private chat with the bot for its token.',
    });
    expect(sent[0].payload.chat_id).toBe('42');
    expect('message_thread_id' in sent[0].payload).toBe(false);
    expect(String(sent[0].payload.text)).toMatch(/^Source backup created\.\nToken: src_[A-Za-z0-9]{32}\nShown only once\.$/);
    const token = String(sent[0].payload.text).match(/src_[A-Za-z0-9]{32}/)![0];
    expect(sent[0].payload.reply_markup).toEqual({
      inline_keyboard: [[
        { text: 'Copy', copy_text: { text: token } },
        { text: 'Delete', callback_data: 'delete' },
      ]],
    });

    const deleted = calls.find((c) => c.url.endsWith('/deleteMessage'));
    expect(deleted!.payload).toEqual({ chat_id: '-1001', message_id: 10 });
  });

  it('deletes the message behind a delete callback', async () => {
    const res = await post(callbackUpdate());

    expect(res.status).toBe(200);
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.telegram.org/bottest-token/deleteMessage',
      'https://api.telegram.org/bottest-token/answerCallbackQuery',
    ]);
    expect(calls[0].payload).toEqual({ chat_id: '42', message_id: 55 });
    expect(calls[1].payload).toEqual({ callback_query_id: 'cb1' });
  });

  it('records the sender seen chat with title and thread', async () => {
    await post(update({
      chat: { id: -1001, type: 'supergroup', title: 'Crew' },
      message_thread_id: 7,
      text: 'hello',
    }));

    expect(await listSeenChats(env.DB, 42)).toEqual([
      { chatId: '-1001', threadId: 7, title: 'Crew', type: 'supergroup' },
    ]);
  });

  it('records seen chats per sender', async () => {
    await post(update({
      chat: { id: -1001, type: 'supergroup', title: 'Crew' },
      text: 'hello',
    }));
    await post(update({
      from: { id: 43, first_name: 'Other' },
      chat: { id: -1001, type: 'supergroup', title: 'Crew' },
      text: 'hello',
    }));

    expect((await listSeenChats(env.DB, 42)).map((c) => c.chatId)).toEqual(['-1001']);
    expect((await listSeenChats(env.DB, 43)).map((c) => c.chatId)).toEqual(['-1001']);
  });

  it('returns 200 when command handling throws', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = new Proxy(env.DB, {
      get(target, prop, receiver) {
        if (prop === 'prepare') {
          return (sql: string) => {
            if (sql.includes('FROM users')) throw new Error('db down');
            return target.prepare(sql);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as D1Database;
    const broken: Env = {
      DB: db,
      TG_TOKEN: env.TG_TOKEN,
      WEBHOOK_SECRET: env.WEBHOOK_SECRET,
      ADMIN_ID: env.ADMIN_ID,
    };

    const res = await handleWebhook(
      broken,
      new Request('http://example.com/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'test-secret',
        },
        body: JSON.stringify(update()),
      }),
      1000,
      'http://example.com',
    );

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(0);
    expect(logged).toHaveBeenCalledOnce();
  });
});
