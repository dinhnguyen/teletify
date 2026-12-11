import { handleCommand } from './commands';
import { recordSeenChat } from './db';
import { deleteMessage, sendMessage } from './telegram';
import type { Env } from './types';
import { parseMessage } from './update';

function secretMatches(provided: string | null, expected: string): boolean {
  if (provided === null) return false;
  const encoder = new TextEncoder();
  const a = encoder.encode(provided);
  const b = encoder.encode(expected);
  return a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
}

export async function handleWebhook(
  env: Env,
  request: Request,
  now: number,
  origin: string,
): Promise<Response> {
  if (!secretMatches(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), env.WEBHOOK_SECRET)) {
    return new Response('Unauthorized', { status: 401 });
  }

  let update: unknown;
  try {
    update = await request.json();
  } catch {
    return new Response('Bad request', { status: 400 });
  }

  const msg = parseMessage(update);
  if (!msg) return new Response('ok');

  try {
    await recordSeenChat(env.DB, msg.fromId, msg.chatId, msg.threadId ?? 0, msg.chatTitle, msg.chatType, now);
  } catch (error) {
    console.error('recordSeenChat failed', error);
  }

  const result = await handleCommand(env, msg, now, origin);
  for (const outgoing of result.replies) {
    await sendMessage(env, outgoing.chatId, outgoing.threadId, outgoing.text);
  }

  if (result.deleteCommand && (msg.chatType === 'group' || msg.chatType === 'supergroup')) {
    await deleteMessage(env, msg.chatId, msg.messageId);
  }

  return new Response('ok');
}
