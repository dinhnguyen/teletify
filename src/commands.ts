import { match } from 'ts-pattern';
import { generateCode } from './auth';
import { consumeInvite, createInvite, createUserIfAbsent, getUser } from './db';
import type { CommandResult, Env, TelegramMessage } from './types';

const UNKNOWN = 'Unknown command. Type /help for the list.';

const HELP = [
  'Commands:',
  '/route here <label> - create or bind a source to this chat',
  '/route set <label> <chat_id>[:thread_id] - create or move a source',
  '/route list - list your sources',
  '/route rotate <label> - new token for a source',
  '/route del <label> - delete a source',
  '/id - show this chat id',
  '/status - show delivery status',
  '/help - show this list',
].join('\n');

function reply(msg: TelegramMessage, text: string): CommandResult {
  return { replies: [{ chatId: msg.chatId, threadId: msg.threadId, text }], deleteCommand: false };
}

function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function parseCommand(text: string): { name: string; args: string[] } | null {
  if (!text.startsWith('/')) return null;
  const [raw, ...args] = text.trim().split(/\s+/);
  return { name: raw.split('@')[0], args };
}

export async function handleCommand(
  env: Env,
  msg: TelegramMessage,
  now: number,
  origin: string,
): Promise<CommandResult> {
  let user = await getUser(env.DB, msg.fromId);
  if (!user && msg.fromId === Number(env.ADMIN_ID)) {
    await createUserIfAbsent(env.DB, msg.fromId, msg.fromFirstName, 'admin', now);
    user = await getUser(env.DB, msg.fromId);
  }

  const parsed = parseCommand(msg.text);
  if (!parsed) return reply(msg, UNKNOWN);

  return match(parsed.name)
    .with('/start', async () => {
      if (user) return reply(msg, 'Already activated.');

      const code = parsed.args[0];
      if (!code || !(await consumeInvite(env.DB, code, now))) return reply(msg, 'Code not usable.');

      await createUserIfAbsent(env.DB, msg.fromId, msg.fromFirstName, 'user', now);
      return reply(msg, 'Activated. Create a source with /route here <label>.');
    })
    .with('/invite', async () => {
      if (user?.role !== 'admin') return reply(msg, 'Admin only.');

      const uses = positiveInt(parsed.args[0], 1);
      const days = positiveInt(parsed.args[1], 7);
      const code = generateCode();
      await createInvite(env.DB, code, uses, now + days * 86_400_000, msg.fromId);

      return reply(
        msg,
        `Invite code ${code}, ${uses} ${uses === 1 ? 'use' : 'uses'}, expires in ${days} ${days === 1 ? 'day' : 'days'}.`,
      );
    })
    .with('/help', async () => reply(msg, HELP))
    .otherwise(async () => reply(msg, UNKNOWN));
}
