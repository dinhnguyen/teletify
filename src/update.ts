import type { TelegramMessage } from './types';

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : null;
}

export function parseMessage(update: unknown): TelegramMessage | null {
  const root = record(update);
  const message = record(root?.message);
  const chat = record(message?.chat);
  const from = record(message?.from);
  if (!message || !chat || !from) return null;

  const messageId = message.message_id;
  const chatId = chat.id;
  const chatType = chat.type;
  const fromId = from.id;
  const fromFirstName = from.first_name;
  const text = message.text;

  if (
    typeof messageId !== 'number' ||
    typeof chatId !== 'number' ||
    typeof chatType !== 'string' ||
    typeof fromId !== 'number' ||
    typeof fromFirstName !== 'string' ||
    typeof text !== 'string'
  ) {
    return null;
  }

  const title = chat.title;
  const threadId = message.message_thread_id;

  return {
    messageId,
    chatId: String(chatId),
    chatType,
    chatTitle: typeof title === 'string' ? title : null,
    threadId: typeof threadId === 'number' ? threadId : null,
    fromId,
    fromFirstName,
    text,
  };
}
