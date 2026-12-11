import type { Env } from './types';

const API = 'https://api.telegram.org';

interface TelegramResponse {
  ok?: boolean;
  description?: string;
  result?: { title?: string; type?: string };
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
): Promise<{ ok: boolean; status: number; description?: string }> {
  const payload: Record<string, unknown> = { chat_id: chatId, text };
  if (threadId) payload.message_thread_id = threadId;
  if (parseMode) payload.parse_mode = parseMode;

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
