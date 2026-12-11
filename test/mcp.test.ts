import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendNotification } from '../mcp/notify';

let calls: Array<{ url: string; init: RequestInit }> = [];

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function reply(status: number, body: unknown): void {
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return Response.json(body, { status });
  });
}

const config = { baseUrl: 'https://teletify.example.workers.dev', token: 'src_test' };

describe('sendNotification', () => {
  it('posts raw text with the source token', async () => {
    reply(200, { ok: true });

    const result = await sendNotification(config, { text: 'Deploy finished' });

    expect(result).toEqual({ ok: true, status: 200 });
    expect(calls[0].url).toBe('https://teletify.example.workers.dev/ingest');
    const headers = new Headers(calls[0].init.headers);
    expect(headers.get('X-Source-Token')).toBe('src_test');
    expect(headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(headers.get('X-Parse-Mode')).toBeNull();
    expect(calls[0].init.body).toBe('Deploy finished');
  });

  it('asks for HTML when parse mode is html', async () => {
    reply(200, { ok: true });

    await sendNotification(config, { text: '<b>done</b>', parseMode: 'html' });

    const headers = new Headers(calls[0].init.headers);
    expect(headers.get('X-Parse-Mode')).toBe('HTML');
  });

  it('returns the worker error for a routed failure', async () => {
    reply(409, { error: 'not_routed' });

    const result = await sendNotification(config, { text: 'hello' });

    expect(result).toEqual({ ok: false, status: 409, error: 'not_routed' });
  });

  it('reports a network failure without throwing', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('connection refused');
    });

    const result = await sendNotification(config, { text: 'hello' });

    expect(result).toEqual({ ok: false, status: 0, error: 'network' });
  });
});
