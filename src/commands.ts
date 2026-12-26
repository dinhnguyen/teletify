import { match } from 'ts-pattern';
import { generateCode, generateId, generateToken, hashToken } from './auth';
import {
  consumeInvite, createInvite, createLoginToken, createSource, createUserIfAbsent, deleteSource,
  getSourceByLabel, getUser, listSources, restoreTokenHash, rotateSource, setSourceDestination,
} from './db';
import { CHAT_ACCESS_ERROR, checkPostAccess } from './destination';
import { formatAge } from './format';
import { getMe } from './telegram';
import type { CommandResult, Env, TelegramMessage, User } from './types';

const UNKNOWN = 'Unknown command. Type /help for the list.';
const START_PRIVATE = 'Send /start <code> to me in a private chat.';
const NOT_ACTIVATED = 'Not activated. Use /start <code>.';
const LABEL_ERROR = 'Labels may contain letters, digits, underscore and hyphen, up to 32 characters.';
const DEST_ERROR = 'Destination must look like -1001234567890 or -1001234567890:7.';
const DEST_OWNER_ERROR = 'You can only route to your own DM or to a group chat.';
const THREAD_GROUP_ERROR = 'A topic id is only valid for a group chat.';
const LABEL_RE = /^[A-Za-z0-9_-]{1,32}$/;

const HELP = [
  'Commands:',
  '/route here <label> - create or bind a source to this chat',
  '/route set <label> <chat_id>[:thread_id] - create or move a source',
  '/route list - list your sources',
  '/route rotate <label> - new token for a source',
  '/route del <label> - delete a source',
  '/id - show this chat id',
  '/status - show delivery status',
  '/login - get a web login link',
  '/help - show this list',
].join('\n');

function reply(msg: TelegramMessage, text: string): CommandResult {
  return { replies: [{ chatId: msg.chatId, threadId: msg.threadId, text }], deleteCommand: false };
}

function quiet(): CommandResult {
  return { replies: [], deleteCommand: false };
}

function isGroupChat(msg: TelegramMessage): boolean {
  return msg.chatType === 'group' || msg.chatType === 'supergroup';
}

interface RouteOptions {
  dm?: boolean;
  copy?: string;
  groupNotice?: string;
  undo?: () => Promise<unknown>;
}

function routeReply(msg: TelegramMessage, text: string, options: RouteOptions = {}): CommandResult {
  const group = isGroupChat(msg);
  const toDm = group && options.dm === true;
  const replies: CommandResult['replies'] = [{
    chatId: toDm ? String(msg.fromId) : msg.chatId,
    threadId: toDm ? null : msg.threadId,
    text,
    ...(options.copy ? { copy: options.copy } : {}),
  }];
  if (toDm && options.groupNotice) {
    replies.push({ chatId: msg.chatId, threadId: msg.threadId, text: options.groupNotice });
  }
  return { replies, deleteCommand: group, ...(options.undo ? { undo: options.undo } : {}) };
}

function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function parseDestination(raw: string | undefined): { chatId: string; threadId: number | null } | null {
  if (!raw) return null;
  const [chatId, threadRaw, ...rest] = raw.split(':');
  if (rest.length > 0 || !/^-?\d+$/.test(chatId)) return null;
  if (threadRaw === undefined) return { chatId, threadId: null };
  if (!/^\d+$/.test(threadRaw)) return null;
  return { chatId, threadId: Number(threadRaw) || null };
}

async function requireActiveUser(env: Env, fromId: number): Promise<User | null> {
  const user = await getUser(env.DB, fromId);
  return user && user.active === 1 ? user : null;
}

async function routeHere(
  env: Env,
  msg: TelegramMessage,
  userId: number,
  label: string,
  now: number,
): Promise<CommandResult> {
  if (!label || !LABEL_RE.test(label)) return routeReply(msg, LABEL_ERROR);

  const existing = await getSourceByLabel(env.DB, userId, label);
  if (existing) {
    if (existing.chatId === null) {
      await setSourceDestination(env.DB, userId, label, msg.chatId, msg.threadId);
      return routeReply(msg, `${label} now sends here.`);
    }
    return routeReply(msg, `Label ${label} already exists.`);
  }

  const token = generateToken();
  const created = await createSource(env.DB, {
    userId,
    label,
    tokenHash: await hashToken(token),
    chatId: msg.chatId,
    threadId: msg.threadId,
    createdAt: now,
  });
  if (!created.ok) return routeReply(msg, `Label ${label} already exists.`);

  return routeReply(
    msg,
    `Source ${label} created.\nToken: ${token}\nShown only once.`,
    {
      dm: true,
      copy: token,
      groupNotice: `${msg.fromFirstName}, source ${label} created. Check your private chat with the bot for its token.`,
      undo: () => deleteSource(env.DB, userId, label),
    },
  );
}

async function routeSet(
  env: Env,
  msg: TelegramMessage,
  userId: number,
  label: string,
  rawDestination: string | undefined,
  now: number,
): Promise<CommandResult> {
  if (!label || !LABEL_RE.test(label)) return routeReply(msg, LABEL_ERROR);

  const destination = parseDestination(rawDestination);
  if (!destination) return routeReply(msg, DEST_ERROR);
  if (!destination.chatId.startsWith('-') && destination.chatId !== String(userId)) {
    return routeReply(msg, DEST_OWNER_ERROR);
  }
  if (!destination.chatId.startsWith('-') && destination.threadId !== null) {
    return routeReply(msg, THREAD_GROUP_ERROR);
  }
  if (
    destination.chatId.startsWith('-') &&
    destination.chatId !== msg.chatId &&
    !(await checkPostAccess(env, userId, destination.chatId, now))
  ) {
    return routeReply(msg, CHAT_ACCESS_ERROR);
  }

  const existing = await getSourceByLabel(env.DB, userId, label);
  if (existing) {
    await setSourceDestination(env.DB, userId, label, destination.chatId, destination.threadId);
    return routeReply(msg, `${label} now sends to ${destination.chatId}${destination.threadId ? ':' + destination.threadId : ''}.`);
  }

  const token = generateToken();
  const created = await createSource(env.DB, {
    userId,
    label,
    tokenHash: await hashToken(token),
    chatId: destination.chatId,
    threadId: destination.threadId,
    createdAt: now,
  });
  if (!created.ok) return routeReply(msg, `Label ${label} already exists.`);

  return routeReply(
    msg,
    `Source ${label} created.\nToken: ${token}\nShown only once.`,
    {
      dm: true,
      copy: token,
      groupNotice: `${msg.fromFirstName}, source ${label} created. Check your private chat with the bot for its token.`,
      undo: () => deleteSource(env.DB, userId, label),
    },
  );
}

async function routeList(env: Env, msg: TelegramMessage, userId: number): Promise<CommandResult> {
  const sources = await listSources(env.DB, userId);
  if (sources.length === 0) return routeReply(msg, 'No sources yet.');

  const lines = sources.map((s) => {
    if (s.chatId === null) return `${s.label} -> not routed`;
    return `${s.label} -> ${s.chatId}${s.threadId === null ? '' : ':' + s.threadId}`;
  });
  return routeReply(msg, lines.join('\n'));
}

async function statusList(
  env: Env,
  msg: TelegramMessage,
  userId: number,
  now: number,
): Promise<CommandResult> {
  const sources = await listSources(env.DB, userId);
  if (sources.length === 0) return routeReply(msg, 'No sources yet.');

  const lines = sources.map((s) => {
    if (s.chatId === null) return `${s.label} | not routed`;
    if (s.lastAt === null) return `${s.label} | never sent`;
    const state = s.lastOk === 1 ? 'ok' : `error ${s.lastCode}${s.lastError ? `: ${s.lastError}` : ''}`;
    return `${s.label} | ${formatAge(now - s.lastAt)} | ${state}`;
  });
  return routeReply(msg, lines.join('\n'));
}

async function routeDel(
  env: Env,
  msg: TelegramMessage,
  userId: number,
  label: string,
): Promise<CommandResult> {
  if (!label || !LABEL_RE.test(label)) return routeReply(msg, LABEL_ERROR);

  const deleted = await deleteSource(env.DB, userId, label);
  return routeReply(msg, deleted ? `Deleted ${label}.` : `No source ${label}.`);
}

async function routeRotate(
  env: Env,
  msg: TelegramMessage,
  userId: number,
  label: string,
): Promise<CommandResult> {
  if (!label || !LABEL_RE.test(label)) return routeReply(msg, LABEL_ERROR);

  const existing = await getSourceByLabel(env.DB, userId, label);
  if (!existing) return routeReply(msg, `No source ${label}.`);

  const token = generateToken();
  const tokenHash = await hashToken(token);
  const rotated = await rotateSource(env.DB, userId, label, tokenHash);
  if (!rotated) return routeReply(msg, `No source ${label}.`);

  return routeReply(
    msg,
    `New token created for ${label}.\nToken: ${token}\nShown only once.`,
    {
      dm: true,
      copy: token,
      groupNotice: `${msg.fromFirstName}, new token for ${label} created. Check your private chat with the bot.`,
      undo: () => restoreTokenHash(env.DB, tokenHash, existing.tokenHash),
    },
  );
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
  if (!parsed) return isGroupChat(msg) ? quiet() : reply(msg, UNKNOWN);

  return match(parsed.name)
    .with('/start', async () => {
      if (msg.chatType !== 'private') return routeReply(msg, START_PRIVATE);
      if (user) return reply(msg, 'Already activated.');

      const code = parsed.args[0];
      if (!code || !(await consumeInvite(env.DB, code, now))) return reply(msg, 'Code not usable.');

      await createUserIfAbsent(env.DB, msg.fromId, msg.fromFirstName, 'user', now);
      return reply(msg, 'Activated. Create a source with /route here <label>.');
    })
    .with('/invite', async () => {
      const active = await requireActiveUser(env, msg.fromId);
      if (!active || active.role !== 'admin') return routeReply(msg, 'Admin only.');

      const uses = positiveInt(parsed.args[0], 1);
      const days = positiveInt(parsed.args[1], 7);
      const code = generateCode();
      await createInvite(env.DB, code, uses, now + days * 86_400_000, msg.fromId);

      const params = new URLSearchParams();
      const username = await getMe(env);
      if (username) params.set('bot', username);
      params.set('code', code);
      const link = `${origin}/guide?${params}`;

      return routeReply(
        msg,
        `Invite code ${code}, ${uses} ${uses === 1 ? 'use' : 'uses'}, expires in ${days} ${days === 1 ? 'day' : 'days'}.\nGuide: ${link}`,
        { dm: true, copy: link },
      );
    })
    .with('/help', async () => reply(msg, HELP))
    .with('/id', async () => {
      const active = await requireActiveUser(env, msg.fromId);
      if (!active) return reply(msg, NOT_ACTIVATED);
      return routeReply(msg, `Chat id: ${msg.chatId}, topic: ${msg.threadId ?? 'none'}.`);
    })
    .with('/status', async () => {
      const active = await requireActiveUser(env, msg.fromId);
      if (!active) return reply(msg, NOT_ACTIVATED);
      return statusList(env, msg, active.userId, now);
    })
    .with('/login', async () => {
      const active = await requireActiveUser(env, msg.fromId);
      if (!active) return reply(msg, NOT_ACTIVATED);

      const id = generateId();
      await createLoginToken(env.DB, id, active.userId, now + 5 * 60_000);
      const link = `${origin}/login?t=${id}`;
      return routeReply(msg, `Login link: ${link}\nExpires in 5 minutes.`, { dm: true, copy: link });
    })
    .with('/route', async () => {
      const active = await requireActiveUser(env, msg.fromId);
      if (!active) return reply(msg, NOT_ACTIVATED);

      return match(parsed.args[0])
        .with('here', async () => routeHere(env, msg, active.userId, parsed.args[1], now))
        .with('set', async () => routeSet(env, msg, active.userId, parsed.args[1], parsed.args[2], now))
        .with('list', async () => routeList(env, msg, active.userId))
        .with('del', async () => routeDel(env, msg, active.userId, parsed.args[1]))
        .with('rotate', async () => routeRotate(env, msg, active.userId, parsed.args[1]))
        .otherwise(async () => (isGroupChat(msg) ? quiet() : routeReply(msg, UNKNOWN)));
    })
    .otherwise(async () => (isGroupChat(msg) ? quiet() : reply(msg, UNKNOWN)));
}
