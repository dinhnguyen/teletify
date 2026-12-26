import { lastSeenAt } from './db';
import { getChat, getChatMember } from './telegram';
import type { ChatInfo, ChatMember, Env } from './types';

export const CHAT_ACCESS_ERROR = 'The bot must be in that chat and you must be able to post there. For a group, send /id there first, then try again.';

const RECENT_MS = 7 * 86_400_000;

function canPost(chat: ChatInfo, member: ChatMember): boolean {
  if (member.status === 'creator') return true;
  if (chat.type === 'channel') return member.status === 'administrator' && member.can_post_messages === true;
  if (member.status === 'administrator') return true;
  if (chat.permissions?.can_send_messages === false) return false;
  if (member.status === 'restricted') return member.is_member === true && member.can_send_messages === true;
  return member.status === 'member';
}

export async function checkPostAccess(
  env: Env,
  userId: number,
  chatId: string,
  now: number,
): Promise<{ chat: ChatInfo; seenAt: number } | null> {
  const chat = await getChat(env, chatId);
  if (!chat) return null;

  const { member, hidden } = await getChatMember(env, chatId, userId);
  if (member) return canPost(chat, member) ? { chat, seenAt: now } : null;
  if (!hidden || chat.type === 'channel' || chat.permissions?.can_send_messages === false) return null;

  // Hidden member lists are only readable by admin bots, so accept a recent message from the user instead.
  const seenAt = await lastSeenAt(env.DB, userId, chatId);
  return seenAt !== null && now - seenAt <= RECENT_MS ? { chat, seenAt } : null;
}
