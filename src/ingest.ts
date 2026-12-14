import { hashToken } from './auth';
import { findSourceByToken, updateStatus } from './db';
import { formatNotification } from './format';
import { sendMessage } from './telegram';
import type { Env } from './types';

const MAX_BODY_BYTES = 64 * 1024;

function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers });
}

export async function handleIngest(env: Env, request: Request, now: number): Promise<Response> {
  if (request.method !== 'POST') {
    return json({ error: 'method' }, 405, { Allow: 'POST' });
  }

  const token = request.headers.get('X-Source-Token');
  if (!token) return json({ error: 'unauthorized' }, 401);

  const source = await findSourceByToken(env.DB, await hashToken(token));
  if (!source) return json({ error: 'unauthorized' }, 401);
  if (source.chatId === null) return json({ error: 'not_routed' }, 409);

  const length = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
    return json({ error: 'too_large' }, 413);
  }

  const body = await request.text();
  if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) {
    return json({ error: 'too_large' }, 413);
  }
  if (!body.trim()) return json({ error: 'empty' }, 400);

  const mode = (request.headers.get('X-Parse-Mode') ?? 'plain').toLowerCase();
  if (mode !== 'plain' && mode !== 'html') return json({ error: 'parse_mode' }, 400);
  const parseMode = mode === 'html' ? 'HTML' : null;

  const chatId = source.chatId;
  const text = formatNotification(source.firstName, source, body, parseMode === 'HTML');

  let result = await sendMessage(env, chatId, source.threadId, text, parseMode);
  if (parseMode && result.status === 400 && result.description?.includes("can't parse entities")) {
    result = await sendMessage(env, chatId, source.threadId, text, null);
  }

  try {
    await updateStatus(env.DB, source.tokenHash, {
      at: now,
      ok: result.ok ? 1 : 0,
      code: result.status,
      error: result.ok ? null : result.description ?? null,
    });
  } catch {}

  if (result.ok) return json({ ok: true }, 200);
  return json({ error: 'telegram', code: result.status }, 502);
}
