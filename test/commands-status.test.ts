import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { handleCommand } from '../src/commands';
import { createSource, createUserIfAbsent, setUserActive, updateStatus } from '../src/db';
import type { TelegramMessage } from '../src/types';
import { resetDb } from './helpers';

const ORIGIN = 'http://example.com';
const NOW = 10_000_000;

beforeEach(resetDb);

function message(overrides: Partial<TelegramMessage> = {}): TelegramMessage {
  return {
    messageId: 1,
    chatId: '42',
    chatType: 'private',
    chatTitle: null,
    threadId: null,
    fromId: 42,
    fromFirstName: 'Hung',
    text: '/status',
    ...overrides,
  };
}

describe('/status', () => {
  it('lists ok, error, never sent and not routed lines for the caller only', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await createUserIfAbsent(env.DB, 43, 'Other', 'user', 0);

    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-100', threadId: null, createdAt: 0,
    });
    await updateStatus(env.DB, 'h1', { at: NOW - 2 * 60_000, ok: 1, code: 200, error: null });

    await createSource(env.DB, {
      userId: 42, label: 'alerts', tokenHash: 'h2', chatId: '-200', threadId: null, createdAt: 0,
    });
    await updateStatus(env.DB, 'h2', { at: NOW - 3 * 3_600_000, ok: 0, code: 403, error: 'Forbidden' });

    await createSource(env.DB, {
      userId: 42, label: 'idle', tokenHash: 'h3', chatId: '-300', threadId: null, createdAt: 0,
    });
    await createSource(env.DB, {
      userId: 42, label: 'pending', tokenHash: 'h4', chatId: null, threadId: null, createdAt: 0,
    });
    await createSource(env.DB, {
      userId: 43, label: 'cv', tokenHash: 'h5', chatId: '43', threadId: null, createdAt: 0,
    });

    const result = await handleCommand(env, message(), NOW, ORIGIN);

    expect(result.replies[0].text).toBe([
      'alerts | 3 hours ago | error 403: Forbidden',
      'backup | 2 minutes ago | ok',
      'idle | never sent',
      'pending | not routed',
    ].join('\n'));
    expect(result.replies[0].text).not.toContain('cv');
  });

  it('reports an empty list', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);

    const result = await handleCommand(env, message(), NOW, ORIGIN);

    expect(result.replies[0].text).toBe('No sources yet.');
  });

  it('rejects an inactive user', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await setUserActive(env.DB, 42, 0);

    const result = await handleCommand(env, message(), NOW, ORIGIN);

    expect(result.replies[0].text).toBe('Not activated. Use /start <code>.');
  });
});
