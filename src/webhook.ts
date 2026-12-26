import { handleCommand } from './commands';
import { recordSeenChat } from './db';
import { answerCallbackQuery, deleteMessage, sendMessage } from './telegram';
import type { CommandResult, Env, TelegramCallback } from './types';
import { parseCallback, parseMessage } from './update';

const DM_FAILED = 'I could not message you privately, so the command was not completed. Open a private chat with me, press Start, and try again.';

function secretMatches(provided: string | null, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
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

  let result: CommandResult;
  try {
    result = await handleCommand(env, msg, now, origin);
  } catch (error) {
    console.error('handleCommand failed', error);
    return new Response('ok');
  }

  try {
    await recordSeenChat(env.DB, msg.fromId, msg.chatId, msg.threadId ?? 0, msg.chatTitle, msg.chatType, now);
  } catch (error) {
    console.error('recordSeenChat failed', error);
  }

  const [primary, ...notices] = result.replies;
  if (primary) {
    const sent = await sendMessage(env, primary.chatId, primary.threadId, primary.text, null, primary.copy);
    if (!sent.ok) {
      try {
        await result.undo?.();
      } catch (error) {
        console.error('undo failed', error);
      }
      if (primary.chatId !== msg.chatId) {
        await sendMessage(env, msg.chatId, msg.threadId, `${msg.fromFirstName}, ${DM_FAILED}`, null);
      }
      return new Response('ok');
    }
  }

  for (const notice of notices) {
    await sendMessage(env, notice.chatId, notice.threadId, notice.text, null, notice.copy);
  }

  if (result.deleteCommand && (msg.chatType === 'group' || msg.chatType === 'supergroup')) {
    await deleteMessage(env, msg.chatId, msg.messageId);
  }

  return new Response('ok');
}
