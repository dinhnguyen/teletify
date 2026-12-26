import { listSeenChats } from './db';
import { getChatMember } from './telegram';
import type { Env } from './types';

export const CHAT_ACCESS_ERROR = 'You and the bot must both be in that chat.';

export async function isInChat(env: Env, userId: number, chatId: string): Promise<boolean> {
  const member = await getChatMember(env, chatId, userId);
  if (member !== null) return member;

  // Telegram only guarantees getChatMember when the bot is an admin, so fall back to chats the user has posted in.
  const chats = await listSeenChats(env.DB, userId);
  return chats.some((c) => c.chatId === chatId);
}
