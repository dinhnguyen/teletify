import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateToken, hashToken } from '../src/auth';
import {
  createSource, createUserIfAbsent, getSourceByLabel, setUserActive,
} from '../src/db';
import { handleIngest } from '../src/ingest';
import type { Env } from '../src/types';
import { resetDb } from './helpers';

let calls: Array<Record<string, unknown>> = [];
let urls: string[] = [];
let queue: Array<{ status: number; body: unknown }> = [];

beforeEach(async () => {
  await resetDb();
  calls = [];
  urls = [];
  queue = [];
  vi.stubGlobal('fetch', async (_input: unknown, init?: RequestInit) => {
    urls.push(String(_input));
    calls.push(JSON.parse(String(init?.body ?? '{}')));
    const next = queue.shift();
    if (!next) throw new Error('unexpected fetch');
    return new Response(JSON.stringify(next.body), {
      status: next.status,
      headers: { 'content-type': 'application/json' },
    });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  expect(queue).toHaveLength(0);
});

async function seed(chatId: string | null = '-100', threadId: number | null = null): Promise<string> {
  const token = generateToken();
  await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
  await createSource(env.DB, {
    userId: 42,
    label: 'backup',
    tokenHash: await hashToken(token),
    chatId,
    threadId,
    createdAt: 0,
  });
  return token;
}

function request(token: string | null, body = 'hi', headers: Record<string, string> = {}): Request {
  const all: Record<string, string> = { ...headers };
  if (token) all['X-Source-Token'] = token;
  return new Request('http://example.com/ingest', { method: 'POST', headers: all, body });
}

function mockSend(status: number, body: object): void {
  queue.push({ status, body });
}

function envWithFailingUpdate(): Env {
  const db = new Proxy(env.DB, {
    get(target, prop, receiver) {
      if (prop === 'prepare') {
        return (sql: string) => {
          if (sql.startsWith('UPDATE sources SET last_at')) throw new Error('db down');
          return target.prepare(sql);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as D1Database;

  return { DB: db, TG_TOKEN: env.TG_TOKEN, WEBHOOK_SECRET: env.WEBHOOK_SECRET, ADMIN_ID: env.ADMIN_ID };
}

describe('authentication and routing', () => {
  it('rejects a missing token', async () => {
    const res = await handleIngest(env, request(null), 1000);

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthorized' });
    expect(calls).toHaveLength(0);
  });

  it('rejects a non-POST request', async () => {
    const res = await handleIngest(env, new Request('http://example.com/ingest', { method: 'GET' }), 1000);

    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe('POST');
    expect(await res.json()).toEqual({ error: 'method' });
  });

  it('rejects a body over 64 KB', async () => {
    const token = await seed();

    const res = await handleIngest(env, request(token, 'a'.repeat(65_537)), 1000);

    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'too_large' });
    expect(calls).toHaveLength(0);
  });

  it('rejects an unknown token', async () => {
    const res = await handleIngest(env, request('src_unknown'), 1000);

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthorized' });
    expect(calls).toHaveLength(0);
  });

  it('rejects a locked user', async () => {
    const token = await seed();
    await setUserActive(env.DB, 42, 0);

    const res = await handleIngest(env, request(token), 1000);

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthorized' });
    expect(calls).toHaveLength(0);
  });

  it('returns 409 for an unrouted source without sending or writing status', async () => {
    const token = await seed(null);

    const res = await handleIngest(env, request(token), 1000);

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'not_routed' });
    expect(calls).toHaveLength(0);
    expect((await getSourceByLabel(env.DB, 42, 'backup'))!.lastAt).toBeNull();
  });

  it('rejects an empty body', async () => {
    const token = await seed();

    const res = await handleIngest(env, request(token, '   '), 1000);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'empty' });
    expect(calls).toHaveLength(0);
  });

  it('rejects an unknown parse mode before calling Telegram', async () => {
    const token = await seed();

    const res = await handleIngest(env, request(token, 'hi', { 'X-Parse-Mode': 'Markdown' }), 1000);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'parse_mode' });
    expect(calls).toHaveLength(0);
  });
});

describe('telegram delivery', () => {
  it('sends plain text and records success', async () => {
    const token = await seed();
    mockSend(200, { ok: true, result: { message_id: 1 } });

    const res = await handleIngest(env, request(token), 1000);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(calls).toEqual([{ chat_id: '-100', text: '[Hung/backup] hi' }]);
    expect(urls).toEqual(['https://api.telegram.org/bottest-token/sendMessage']);
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toMatchObject({
      lastAt: 1000, lastOk: 1, lastCode: 200, lastError: null,
    });
  });

  it('records a Telegram failure as 502', async () => {
    const token = await seed();
    mockSend(403, { ok: false, description: 'Forbidden' });

    const res = await handleIngest(env, request(token), 1000);

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'telegram', code: 403 });
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toMatchObject({
      lastAt: 1000, lastOk: 0, lastCode: 403, lastError: 'Forbidden',
    });
  });

  it('escapes the prefix when sending HTML', async () => {
    const token = generateToken();
    await createUserIfAbsent(env.DB, 42, '<b>Hung</b>', 'user', 0);
    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: await hashToken(token), chatId: '-100', threadId: null, createdAt: 0,
    });
    mockSend(200, { ok: true });

    const res = await handleIngest(env, request(token, '<i>hi</i>', { 'X-Parse-Mode': 'HTML' }), 1000);

    expect(res.status).toBe(200);
    expect(calls[0].text).toBe('[&lt;b&gt;Hung&lt;/b&gt;/backup] <i>hi</i>');
  });

  it('passes HTML parse mode and the topic', async () => {
    const token = await seed('-100', 7);
    mockSend(200, { ok: true });

    const res = await handleIngest(env, request(token, '<b>hi</b>', { 'X-Parse-Mode': 'HTML' }), 1000);

    expect(res.status).toBe(200);
    expect(calls[0]).toEqual({
      chat_id: '-100', message_thread_id: 7, parse_mode: 'HTML', text: '[Hung/backup] <b>hi</b>',
    });
  });

  it('retries without parse mode when entities cannot be parsed', async () => {
    const token = await seed();
    mockSend(400, { ok: false, description: "Bad Request: can't parse entities: unsupported tag" });
    mockSend(200, { ok: true });

    const res = await handleIngest(env, request(token, '<b>hi', { 'X-Parse-Mode': 'HTML' }), 1000);

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls[0].parse_mode).toBe('HTML');
    expect('parse_mode' in calls[1]).toBe(false);
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toMatchObject({ lastOk: 1, lastCode: 200 });
  });

  it('returns 502 when Telegram is unreachable', async () => {
    const token = await seed();

    const res = await handleIngest(env, request(token), 1000);

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'telegram', code: 0 });
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toMatchObject({
      lastOk: 0, lastCode: 0, lastError: 'network error',
    });
  });

  it('returns 200 even when the status write fails', async () => {
    const token = await seed();
    mockSend(200, { ok: true });

    const res = await handleIngest(envWithFailingUpdate(), request(token), 1000);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});
