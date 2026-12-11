import { handleCommand } from './commands';
import { recordSeenChat } from './db';
import { answerCallbackQuery, deleteMessage, sendMessage } from './telegram';
import type { CommandResult, Env, TelegramCallback } from './types';
import { parseCallback, parseMessage } from './update';

function secretMatches(provided: string | null, expected: string): boolean {
  if (provided === null) return false;
  const encoder = new TextEncoder();
  const a = encoder.encode(provided);
  const b = encoder.encode(expected);
  return a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
}

async function handleCallback(env: Env, callback: TelegramCallback): Promise<void> {
  if (callback.data !== 'delete') {
    await answerCallbackQuery(env, callback.id);
    return;
  }

  const deleted = await deleteMessage(env, callback.chatId, callback.messageId);
  await answerCallbackQuery(env, callback.id, deleted ? undefined : 'Could not delete this message.');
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
  if (!msg) {
    const callback = parseCallback(update);
    if (callback) await handleCallback(env, callback);
    return new Response('ok');
  }

  try {
    await recordSeenChat(env.DB, msg.fromId, msg.chatId, msg.threadId ?? 0, msg.chatTitle, msg.chatType, now);
  } catch (error) {
    console.error('recordSeenChat failed', error);
  }

  let result: CommandResult;
  try {
    result = await handleCommand(env, msg, now, origin);
  } catch (error) {
    console.error('handleCommand failed', error);
    return new Response('ok');
  }

  for (const outgoing of result.replies) {
    await sendMessage(env, outgoing.chatId, outgoing.threadId, outgoing.text, null, outgoing.copy);
  }

  if (result.deleteCommand && (msg.chatType === 'group' || msg.chatType === 'supergroup')) {
    await deleteMessage(env, msg.chatId, msg.messageId);
  }

  return new Response('ok');
}
