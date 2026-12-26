import type { Env } from './types';

const API = 'https://api.telegram.org';

interface TelegramResponse {
  ok?: boolean;
  description?: string;
  result?: { title?: string; type?: string; username?: string; status?: string; is_member?: boolean };
}

async function call(
  env: Env,
  method: string,
  payload: Record<string, unknown>,
): Promise<{ status: number; data: TelegramResponse }> {
  const res = await fetch(`${API}/bot${env.TG_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });

  let data: TelegramResponse = {};
  try {
    data = (await res.json()) as TelegramResponse;
  } catch {
    data = {};
  }

  return { status: res.status, data };
}

export async function sendMessage(
  env: Env,
  chatId: string,
  threadId: number | null,
  text: string,
  parseMode?: 'HTML' | null,
  copy?: string,
): Promise<{ ok: boolean; status: number; description?: string }> {
  const payload: Record<string, unknown> = { chat_id: chatId, text };
  if (threadId) payload.message_thread_id = threadId;
  if (parseMode) payload.parse_mode = parseMode;
  if (copy) {
    payload.reply_markup = {
      inline_keyboard: [[
        { text: 'Copy', copy_text: { text: copy } },
        { text: 'Delete', callback_data: 'delete' },
      ]],
    };
  }

  try {
    const { status, data } = await call(env, 'sendMessage', payload);
    return {
      ok: status >= 200 && status < 300 && data.ok === true,
      status,
      description: data.description,
    };
  } catch {
    return { ok: false, status: 0, description: 'network error' };
  }
}

export async function deleteMessage(env: Env, chatId: string, messageId: number): Promise<boolean> {
  try {
    const { status, data } = await call(env, 'deleteMessage', { chat_id: chatId, message_id: messageId });
    return status >= 200 && status < 300 && data.ok === true;
  } catch {
    return false;
  }
}

export async function answerCallbackQuery(env: Env, id: string, text?: string): Promise<boolean> {
  try {
    const payload: Record<string, unknown> = { callback_query_id: id };
    if (text) payload.text = text;
    const { status, data } = await call(env, 'answerCallbackQuery', payload);
    return status >= 200 && status < 300 && data.ok === true;
  } catch {
    return false;
  }
}

export async function getMe(env: Env): Promise<string | null> {
  try {
    const { status, data } = await call(env, 'getMe', {});
    if (status < 200 || status >= 300 || data.ok !== true) return null;
    return data.result?.username ?? null;
  } catch {
    return null;
  }
}

export async function getChatMember(env: Env, chatId: string, userId: number): Promise<boolean | null> {
  try {
    const { status, data } = await call(env, 'getChatMember', { chat_id: chatId, user_id: userId });
    if (status < 200 || status >= 300 || data.ok !== true) return null;
    const member = data.result;
    if (member?.status === 'restricted') return member.is_member === true;
    return ['creator', 'administrator', 'member'].includes(member?.status ?? '');
  } catch {
    return null;
  }
}

export async function getChat(
  env: Env,
  chatId: string,
): Promise<{ ok: boolean; title?: string; type?: string }> {
  try {
    const { status, data } = await call(env, 'getChat', { chat_id: chatId });
    return {
      ok: status >= 200 && status < 300 && data.ok === true,
      title: data.result?.title,
      type: data.result?.type,
    };
  } catch {
    return { ok: false };
  }
}
