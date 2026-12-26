import { generateCode, generateId, generateToken, hashToken } from './auth';
import {
  consumeLoginToken, createInvite, createSession, createSource, deleteSession, deleteSource,
  getSession, getSourceByLabel, getUser, listSeenChats, listSources, listUsers,
  recordSeenChat, rotateSource, setSourceDestination, setUserActive, updateStatus,
} from './db';
import { CHAT_ACCESS_ERROR, checkPostAccess } from './destination';
import { formatAge, formatNotification } from './format';
import { handleGuide } from './guide';
import { SECURITY_HEADERS, escapeHtml, page } from './page';
import { getChat, getMe, sendMessage } from './telegram';
import type { Env, SeenChat, Source, User } from './types';

const LABEL_RE = /^[A-Za-z0-9_-]{1,32}$/;
const LABEL_ERROR = 'Labels may contain letters, digits, underscore and hyphen, up to 32 characters.';
const DEST_ERROR = 'Chat id must look like -1001234567890.';
const DM_ERROR = 'The bot cannot message you. Open a private chat with it, press Start, and try again.';
const SESSION_COOKIE = 'sid';
const SESSION_SECONDS = 7 * 86_400;

function redirect(location: string, status = 302): Response {
  return new Response(null, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      Location: location,
      'Cache-Control': 'no-store',
    },
  });
}

function textResponse(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function cookieValue(request: Request, name: string): string | null {
  const cookie = request.headers.get('Cookie');
  if (!cookie) return null;
  for (const part of cookie.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
}

async function currentUser(env: Env, request: Request, now: number): Promise<User | null> {
  const id = cookieValue(request, SESSION_COOKIE);
  if (!id) return null;
  const userId = await getSession(env.DB, id, now);
  if (userId === null) return null;
  const user = await getUser(env.DB, userId);
  return user && user.active === 1 ? user : null;
}

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
}

async function readForm(request: Request): Promise<FormData | null> {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}

function seenLabel(chat: SeenChat, userId: number): string {
  if (chat.chatId === String(userId)) return 'Direct message with the bot';
  const kind = chat.type === 'channel' ? 'Channel' : 'Group';
  const base = `${kind} · ${chat.title ?? chat.chatId}`;
  return chat.threadId ? `${base} · topic ${chat.threadId}` : base;
}

function describeDestination(source: Source, chats: SeenChat[]): string {
  if (source.chatId === null) return 'Not routed yet';
  if (source.chatId === String(source.userId)) return 'Direct message';

  const seen = chats.find(
    (c) => c.chatId === source.chatId && c.threadId === (source.threadId ?? 0),
  );
  const kind = seen?.type === 'channel' ? 'Channel' : 'Group';
  const title = seen?.title ?? source.chatId;
  const topic = source.threadId ? ` · topic ${source.threadId}` : '';
  return `${kind} · ${title}${topic}`;
}

function dashboard(
  user: User,
  sources: Source[],
  chats: SeenChat[],
  now: number,
  notice: { text: string; error: boolean } | null = null,
): Response {
  const rows = sources.map((s) => {
    const status = s.lastAt === null
      ? '<td class="status"><span class="dot"></span>never sent</td>'
      : s.lastOk === 1
        ? `<td class="status ok"><span class="dot"></span>${escapeHtml(formatAge(now - s.lastAt))}</td>`
        : `<td class="status err"><span class="dot"></span>${escapeHtml(`${formatAge(now - s.lastAt)} · Telegram ${s.lastCode ?? 'error'}`)}</td>`;

    const test = s.chatId === null
      ? ''
      : `<form method="post" action="/test"><input type="hidden" name="label" value="${escapeHtml(s.label)}"><button class="link-btn" type="submit">Test</button></form>`;

    return `<tr>
      <td class="label">${escapeHtml(s.label)}</td>
      <td class="dest">${escapeHtml(describeDestination(s, chats))}</td>
      ${status}
      <td class="row-actions">
        <a href="/sources/edit?label=${escapeHtml(encodeURIComponent(s.label))}">Edit</a>
        ${test}
        <form method="post" action="/rotate" onsubmit="return confirm('Rotate ${escapeHtml(s.label)}? The current token stops working.')"><input type="hidden" name="label" value="${escapeHtml(s.label)}"><button class="link-btn" type="submit">Rotate</button></form>
        <form method="post" action="/delete" onsubmit="return confirm('Delete ${escapeHtml(s.label)}? Its token stops working.')"><input type="hidden" name="label" value="${escapeHtml(s.label)}"><button class="link-btn danger" type="submit">Delete</button></form>
      </td>
    </tr>`;
  });

  const table = sources.length === 0
    ? '<p class="empty">No sources yet. Create one to get its token.</p>'
    : `<table>
        <thead><tr><th>Label</th><th>Destination</th><th>Last send</th><th></th></tr></thead>
        <tbody>${rows.join('')}</tbody>
      </table>`;

  const unrouted = sources.filter((s) => s.chatId === null).map((s) => escapeHtml(s.label));
  const hint = unrouted.length === 0
    ? ''
    : ` <b>${unrouted.join(', ')}</b> ${unrouted.length === 1 ? 'has' : 'have'} no destination yet.`;

  return page('Your sources', user, `
    <h1>Your sources</h1>
    <p class="sub">One token per source. Send a message to the Worker, it arrives in the destination below.</p>
    ${notice ? `<div class="note${notice.error ? ' note-error' : ''}">${escapeHtml(notice.text)}</div>` : ''}
    <div class="sheet" style="padding:0">
      <div style="padding:24px 30px 0;display:flex;align-items:baseline;justify-content:space-between;gap:16px">
        <h2 style="font-size:19px;margin:0">${sources.length} ${sources.length === 1 ? 'source' : 'sources'}</h2>
        <a class="btn btn-primary" href="/sources/new" style="font-size:13.33px;height:34px">New source</a>
      </div>
      <div style="padding:14px 30px 20px">
        ${table}
        <p class="hint">You can also create a source from Telegram: send <span class="mono">/route here backup</span> in the chat that should receive it.${hint}</p>
      </div>
    </div>
  `);
}

interface FormValues {
  label: string;
  mode: 'seen' | 'manual' | 'later';
  seen: string;
  chatId: string;
  threadId: string;
}

function formPage(
  user: User,
  chats: SeenChat[],
  values: FormValues,
  error: string | null,
  status = 200,
  editingLabel?: string,
): Response {
  const editing = editingLabel !== undefined;
  const options = chats
    .map((c) => `<option value="${escapeHtml(`${c.chatId}:${c.threadId}`)}"${values.seen === `${c.chatId}:${c.threadId}` ? ' selected' : ''}>${escapeHtml(seenLabel(c, user.userId))}</option>`)
    .join('');

  const picker = chats.length === 0
    ? '<option value="">No chats seen yet</option>'
    : options;

  const choice = (mode: FormValues['mode'], id: string, title: string, desc: string, extra: string) => `
    <div class="choice${values.mode === mode ? ' selected' : ''}">
      <input type="radio" id="${id}" name="mode" value="${mode}"${values.mode === mode ? ' checked' : ''}>
      <div style="flex:1;min-width:0">
        <label for="${id}">
          <span class="t">${title}</span>
          <span class="d">${desc}</span>
        </label>
        ${extra}
      </div>
    </div>`;

  const laterTitle = editing ? 'No destination yet' : 'Set later in Telegram';
  const laterDesc = editing
    ? 'Stop sending until you route it again'
    : `Route it with /route here ${escapeHtml(values.label)} after creating`;

  return page(editing ? 'Edit destination' : 'New source', user, `
    <h1>${editing ? 'Edit destination' : 'New source'}</h1>
    <p class="sub">${editing ? 'Change where this source sends its messages.' : 'The token is shown once, right after you create the source.'}</p>
    <div class="sheet" style="max-width:560px">
      <form method="post" action="${editing ? '/sources/edit' : '/sources/new'}">
        ${error ? `<div class="note note-error">${escapeHtml(error)}</div>` : ''}
        <div class="field">
          ${editing ? '<label>Label</label>' : '<label for="label">Label</label>'}
          ${editing
            ? `<p class="mono" style="margin:0">${escapeHtml(editingLabel)}</p><input type="hidden" name="label" value="${escapeHtml(editingLabel)}">`
            : `<input id="label" name="label" type="text" value="${escapeHtml(values.label)}" autocomplete="off">
          <div class="help">${LABEL_ERROR}</div>`}
        </div>

        <div class="field">
          <label>Destination</label>
          <div class="choices">
            ${choice('seen', 'dest-seen', 'Chat the bot has seen', 'Pick from chats the bot has received a message from.',
    `<select name="seen" aria-label="Seen chat"${values.mode === 'seen' ? '' : ' disabled'}>${picker}</select>`)}
            ${choice('manual', 'dest-manual', 'Another chat', 'Paste a chat id. The bot must be a member and you must be able to post there.',
    `<div class="inline">
                  <input type="text" name="chat_id" value="${escapeHtml(values.chatId)}" placeholder="-1001234567890" aria-label="Chat id"${values.mode === 'manual' ? '' : ' disabled'}>
                  <input type="number" name="thread_id" value="${escapeHtml(values.threadId)}" placeholder="Topic id (optional)" aria-label="Topic id"${values.mode === 'manual' ? '' : ' disabled'}>
                </div>`)}
            ${choice('later', 'dest-later', laterTitle, laterDesc, '')}
          </div>
          <div class="help">Chats appear here after the bot receives a message from them. A group moved to a supergroup changes its id.</div>
        </div>

        <div class="form-actions">
          <button class="btn btn-primary" type="submit">${editing ? 'Save destination' : 'Create source'}</button>
          <a class="btn btn-quiet" href="/">Cancel</a>
        </div>
      </form>
    </div>
    <script>
      const radios = [...document.querySelectorAll('input[name="mode"]')];
      function sync() {
        const picked = document.querySelector('input[name="mode"]:checked')?.value;
        for (const choice of document.querySelectorAll('.choice')) {
          choice.classList.toggle('selected', choice.querySelector('input[name="mode"]')?.checked ?? false);
        }
        document.querySelector('select[name="seen"]').disabled = picked !== 'seen';
        document.querySelector('input[name="chat_id"]').disabled = picked !== 'manual';
        document.querySelector('input[name="thread_id"]').disabled = picked !== 'manual';
      }
      radios.forEach((radio) => radio.addEventListener('change', sync));
    </script>
  `, status);
}

function tokenPage(user: User, source: Source, token: string, chats: SeenChat[]): Response {
  const routed = source.chatId !== null;

  return page('Source created', user, `
    <h1>Source created</h1>
    <p class="sub">${routed ? 'Paste this token into the job or service that will send messages.' : 'The token works now. Nothing is sent until the source has a destination.'}</p>
    <div class="sheet" style="max-width:620px">
      <h2 style="font-size:19px">${escapeHtml(source.label)}</h2>
      <p class="dest" style="margin:4px 0 0">${escapeHtml(describeDestination(source, chats))}</p>

      <div class="token-box"><input class="token" type="text" readonly value="${escapeHtml(token)}" aria-label="Source token"></div>

      <div class="form-actions" style="margin-top:10px">
        <button class="btn btn-primary" type="button" data-copy="${escapeHtml(token)}">Copy token</button>
      </div>

      ${routed ? '' : `<div class="note">
        Send <span class="mono">/route here ${escapeHtml(source.label)}</span> in the chat that should receive it. Until then, <span class="mono">/ingest</span> returns <span class="mono">409 not_routed</span>.
      </div>`}

      <p class="hint" style="margin-top:22px">Shown only once. If you lose it, rotate the source and update the job with the new token.</p>
    </div>
  `);
}

function parseThread(raw: string): number | null | undefined {
  if (raw === '') return null;
  if (!/^\d+$/.test(raw)) return undefined;
  return Number(raw) || null;
}

type DestinationResult =
  | { ok: true; chatId: string | null; threadId: number | null }
  | { ok: false; error: string };

async function resolveDestination(
  env: Env,
  user: User,
  chats: SeenChat[],
  values: FormValues,
  now: number,
): Promise<DestinationResult> {
  if (values.mode === 'seen') {
    const split = values.seen.lastIndexOf(':');
    const seenChatId = split > 0 ? values.seen.slice(0, split) : '';
    const seenThread = split > 0 ? parseThread(values.seen.slice(split + 1)) : undefined;
    const match = chats.find((c) => c.chatId === seenChatId && c.threadId === (seenThread ?? 0));

    if (!match) {
      return { ok: false, error: 'That chat is not in the list. Pick another destination.' };
    }
    if (match.chatId.startsWith('-') && !(await checkPostAccess(env, user.userId, match.chatId, now))) {
      return { ok: false, error: CHAT_ACCESS_ERROR };
    }
    return { ok: true, chatId: match.chatId, threadId: match.threadId || null };
  }

  if (values.mode === 'manual') {
    const thread = parseThread(values.threadId);
    if (!/^-?\d+$/.test(values.chatId)) {
      return { ok: false, error: DEST_ERROR };
    }
    if (!values.chatId.startsWith('-') && values.chatId !== String(user.userId)) {
      return { ok: false, error: 'You can only route to your own DM or to a group chat.' };
    }
    if (thread === undefined) {
      return { ok: false, error: 'Topic id must be a number.' };
    }
    if (!values.chatId.startsWith('-') && thread !== null) {
      return { ok: false, error: 'A topic id is only valid for a group chat.' };
    }

    if (!values.chatId.startsWith('-')) {
      const chat = await getChat(env, values.chatId);
      if (!chat) return { ok: false, error: DM_ERROR };
      await recordSeenChat(env.DB, user.userId, values.chatId, 0, null, chat.type ?? 'private', now);
      return { ok: true, chatId: values.chatId, threadId: null };
    }

    const access = await checkPostAccess(env, user.userId, values.chatId, now);
    if (!access) return { ok: false, error: CHAT_ACCESS_ERROR };

    const { chat, seenAt } = access;
    await recordSeenChat(env.DB, user.userId, values.chatId, thread ?? 0, chat.title ?? null, chat.type ?? 'unknown', seenAt);
    return { ok: true, chatId: values.chatId, threadId: thread };
  }

  return { ok: true, chatId: null, threadId: null };
}

async function createFromForm(
  env: Env,
  user: User,
  request: Request,
  now: number,
): Promise<Response> {
  const form = await readForm(request);
  if (!form) return textResponse(400, 'Bad request.');
  const chats = await listSeenChats(env.DB, user.userId);
  const modeRaw = field(form, 'mode');
  const values: FormValues = {
    label: field(form, 'label').trim(),
    mode: modeRaw === 'manual' || modeRaw === 'later' ? modeRaw : 'seen',
    seen: field(form, 'seen'),
    chatId: field(form, 'chat_id').trim(),
    threadId: field(form, 'thread_id').trim(),
  };

  if (!LABEL_RE.test(values.label)) {
    return formPage(user, chats, values, LABEL_ERROR, 400);
  }

  const destination = await resolveDestination(env, user, chats, values, now);
  if (!destination.ok) {
    return formPage(user, chats, values, destination.error, 400);
  }

  const token = generateToken();
  const tokenHash = await hashToken(token);
  const created = await createSource(env.DB, {
    userId: user.userId,
    label: values.label,
    tokenHash,
    chatId: destination.chatId,
    threadId: destination.threadId,
    createdAt: now,
  });

  if (!created.ok) {
    return formPage(user, chats, values, `Label ${values.label} already exists.`, 400);
  }

  return tokenPage(user, {
    id: created.id,
    userId: user.userId,
    label: values.label,
    tokenHash,
    chatId: destination.chatId,
    threadId: destination.threadId,
    createdAt: now,
    lastAt: null,
    lastOk: null,
    lastCode: null,
    lastError: null,
  }, token, chats);
}

async function adminPage(
  env: Env,
  user: User,
  now: number,
  code: string | null,
  origin: string,
): Promise<Response> {
  const users = await listUsers(env.DB);

  let guide: string | null = null;
  if (code) {
    const params = new URLSearchParams({ code });
    const username = await getMe(env);
    if (username) params.set('bot', username);
    guide = `${origin}/guide?${params}`;
  }

  const rows = users.map((u) => {
    const action = u.userId === user.userId
      ? '<span class="dest">you</span>'
      : `<form method="post" action="/admin/user">
          <input type="hidden" name="user_id" value="${u.userId}">
          <input type="hidden" name="active" value="${u.active === 1 ? '0' : '1'}">
          <button class="link-btn${u.active === 1 ? ' danger' : ''}" type="submit">${u.active === 1 ? 'Lock' : 'Unlock'}</button>
        </form>`;

    return `<tr>
      <td class="label user-name" data-label="Name"><span class="micro">Name</span>${escapeHtml(u.firstName)}</td>
      <td class="dest user-id" data-label="Telegram id"><span class="micro">Telegram id</span><span class="mono">${u.userId}</span></td>
      <td class="user-role" data-label="Role"><span class="micro">Role</span><span class="pill ${u.role === 'admin' ? 'pill-admin' : 'pill-user'}">${u.role}</span></td>
      <td class="user-status" data-label="Status"><span class="micro">Status</span>${u.active === 1 ? '<span class="status ok"><span class="dot"></span>active</span>' : '<span class="pill pill-locked">locked</span>'}</td>
      <td class="row-actions">${action}</td>
    </tr>`;
  });

  return page('Admin', user, `
    <h1>Invite a user</h1>
    <p class="sub">Share the guide link or the code. The new user sends <span class="mono">/start &lt;code&gt;</span> to the bot in a private chat.</p>

    <div class="sheet">
      <form method="post" action="/admin/invite" class="form-row form-row-end">
        <div class="field field-narrow">
          <label for="uses">Uses</label>
          <input id="uses" name="uses" type="number" value="1" min="1">
        </div>
        <div class="field field-narrow">
          <label for="days">Valid days</label>
          <input id="days" name="days" type="number" value="7" min="1">
        </div>
        <button class="btn btn-primary" style="height:42px" type="submit">Create invite</button>
      </form>
      ${code && guide ? `<div class="note" style="margin-top:18px">
        <p style="margin:0 0 8px">Invite code <span class="mono">${escapeHtml(code)}</span></p>
        <div class="token-box"><input class="token" type="text" readonly value="${escapeHtml(guide)}" aria-label="Invite guide link"></div>
        <div class="form-actions" style="margin-top:10px">
          <button class="btn btn-primary" type="button" data-copy="${escapeHtml(guide)}">Copy guide link</button>
        </div>
      </div>` : ''}
    </div>

    <h1 style="margin-top:52px">Users</h1>
    <p class="sub">Locking a user also stops every source they own.</p>

    <div class="sheet" style="padding:0">
      <div class="admin-users">
        <table>
          <thead><tr><th>Name</th><th>Telegram id</th><th>Role</th><th>Status</th><th></th></tr></thead>
          <tbody>${rows.join('')}</tbody>
        </table>
      </div>
      <div style="height:14px"></div>
    </div>
  `);
}

function expiredLink(): Response {
  return page('Link expired', null, `
      <div class="center">
        <h1 style="margin-top:40px">Link expired.</h1>
        <p>Login links work once and last five minutes. Send <span class="mono">/login</span> to the bot to get a new one.</p>
      </div>
    `, 400);
}

function signInPage(): Response {
  return page('Sign in', null, `
      <div class="center">
        <h1 style="margin-top:40px">Sign in</h1>
        <p>Send <span class="mono">/login</span> to the bot in a private chat and open the link it sends.</p>
      </div>
    `);
}

function handleLogin(url: URL): Response {
  const id = url.searchParams.get('t');
  if (!id) return signInPage();

  return page('Log in', null, `
    <div class="center">
      <h1 style="margin-top:40px">Log in</h1>
      <p>This link works once and lasts five minutes.</p>
      <form method="post" action="/login" style="margin-top:24px">
        <input type="hidden" name="t" value="${escapeHtml(id)}">
        <button class="btn btn-primary" type="submit">Log in</button>
      </form>
    </div>
  `);
}

async function handleLoginSubmit(env: Env, request: Request, now: number): Promise<Response> {
  const form = await readForm(request);
  const id = form ? field(form, 't') : '';
  const userId = id ? await consumeLoginToken(env.DB, id, now) : null;

  if (userId === null) return expiredLink();

  const session = generateId();
  await createSession(env.DB, session, userId, now + SESSION_SECONDS * 1000);

  return new Response(null, {
    status: 302,
    headers: {
      ...SECURITY_HEADERS,
      Location: '/',
      'Set-Cookie': `${SESSION_COOKIE}=${session}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_SECONDS}`,
      'Cache-Control': 'no-store',
    },
  });
}

async function handleLogout(env: Env, request: Request): Promise<Response> {
  const session = cookieValue(request, SESSION_COOKIE);
  if (session) await deleteSession(env.DB, session);

  return new Response(null, {
    status: 303,
    headers: {
      ...SECURITY_HEADERS,
      Location: '/login',
      'Set-Cookie': `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`,
      'Cache-Control': 'no-store',
    },
  });
}

export async function handleWeb(env: Env, request: Request, url: URL, now: number): Promise<Response> {
  if (url.pathname === '/login' && request.method === 'GET') {
    return handleLogin(url);
  }

  if (url.pathname === '/login' && request.method === 'POST') {
    return handleLoginSubmit(env, request, now);
  }

  if (url.pathname === '/logout' && request.method === 'POST') {
    return handleLogout(env, request);
  }

  if (url.pathname === '/guide' && request.method === 'GET') {
    return handleGuide(env, url);
  }

  const user = await currentUser(env, request, now);
  if (!user) return redirect('/login');

  if (url.pathname === '/' && request.method === 'GET') {
    const [sources, chats] = await Promise.all([
      listSources(env.DB, user.userId),
      listSeenChats(env.DB, user.userId),
    ]);
    const notice = url.searchParams.get('edit') === 'ok'
      ? { text: 'Destination updated.', error: false }
      : url.searchParams.get('test') === 'ok'
        ? { text: 'Test message sent.', error: false }
        : url.searchParams.get('test') === 'failed'
          ? { text: 'Test message failed. Check the destination.', error: true }
          : null;
    return dashboard(user, sources, chats, now, notice);
  }

  if (url.pathname === '/sources/new' && request.method === 'GET') {
    const chats = await listSeenChats(env.DB, user.userId);
    const selected = chats[0];
    return formPage(user, chats, {
      label: '',
      mode: 'seen',
      seen: selected ? `${selected.chatId}:${selected.threadId}` : '',
      chatId: '',
      threadId: '',
    }, null);
  }

  if (url.pathname === '/sources/new' && request.method === 'POST') {
    return createFromForm(env, user, request, now);
  }

  if (url.pathname === '/sources/edit' && request.method === 'GET') {
    const label = url.searchParams.get('label') ?? '';
    if (!LABEL_RE.test(label)) return textResponse(400, LABEL_ERROR);

    const [source, chats] = await Promise.all([
      getSourceByLabel(env.DB, user.userId, label),
      listSeenChats(env.DB, user.userId),
    ]);
    if (!source) return textResponse(404, `No source ${label}.`);

    let values: FormValues;
    if (source.chatId === null) {
      values = { label, mode: 'later', seen: '', chatId: '', threadId: '' };
    } else {
      const match = chats.find(
        (c) => c.chatId === source.chatId && c.threadId === (source.threadId ?? 0),
      );
      values = match
        ? { label, mode: 'seen', seen: `${match.chatId}:${match.threadId}`, chatId: '', threadId: '' }
        : {
            label,
            mode: 'manual',
            seen: '',
            chatId: source.chatId,
            threadId: source.threadId === null ? '' : String(source.threadId),
          };
    }

    return formPage(user, chats, values, null, 200, label);
  }

  if (url.pathname === '/sources/edit' && request.method === 'POST') {
    const form = await readForm(request);
    if (!form) return textResponse(400, 'Bad request.');
    const label = field(form, 'label').trim();
    if (!LABEL_RE.test(label)) return textResponse(400, LABEL_ERROR);

    const source = await getSourceByLabel(env.DB, user.userId, label);
    if (!source) return textResponse(404, `No source ${label}.`);

    const chats = await listSeenChats(env.DB, user.userId);
    const modeRaw = field(form, 'mode');
    const values: FormValues = {
      label,
      mode: modeRaw === 'manual' || modeRaw === 'later' ? modeRaw : 'seen',
      seen: field(form, 'seen'),
      chatId: field(form, 'chat_id').trim(),
      threadId: field(form, 'thread_id').trim(),
    };

    const destination = await resolveDestination(env, user, chats, values, now);
    if (!destination.ok) {
      return formPage(user, chats, values, destination.error, 400, label);
    }

    const updated = await setSourceDestination(
      env.DB, user.userId, label, destination.chatId, destination.threadId,
    );
    if (!updated) return textResponse(404, `No source ${label}.`);
    return redirect('/?edit=ok', 303);
  }

  if (url.pathname === '/test' && request.method === 'POST') {
    const form = await readForm(request);
    if (!form) return textResponse(400, 'Bad request.');
    const label = field(form, 'label');
    if (!LABEL_RE.test(label)) return textResponse(400, LABEL_ERROR);

    const source = await getSourceByLabel(env.DB, user.userId, label);
    if (!source) return textResponse(404, `No source ${label}.`);
    if (source.chatId === null) return textResponse(409, 'Source has no destination.');

    const text = formatNotification(user.firstName, source, 'Test message from Teletify.', false);
    const result = await sendMessage(env, source.chatId, source.threadId, text, null);

    try {
      await updateStatus(env.DB, source.tokenHash, {
        at: now,
        ok: result.ok ? 1 : 0,
        code: result.status,
        error: result.ok ? null : result.description ?? null,
      });
    } catch {}

    return redirect(result.ok ? '/?test=ok' : '/?test=failed', 303);
  }

  if (url.pathname === '/rotate' && request.method === 'POST') {
    const form = await readForm(request);
    if (!form) return textResponse(400, 'Bad request.');
    const label = field(form, 'label');
    if (!LABEL_RE.test(label)) return textResponse(400, LABEL_ERROR);

    const token = generateToken();
    const rotated = await rotateSource(env.DB, user.userId, label, await hashToken(token));
    if (!rotated) return textResponse(404, `No source ${label}.`);

    const source = await getSourceByLabel(env.DB, user.userId, label);
    const chats = await listSeenChats(env.DB, user.userId);
    return tokenPage(user, source!, token, chats);
  }

  if (url.pathname === '/delete' && request.method === 'POST') {
    const form = await readForm(request);
    if (!form) return textResponse(400, 'Bad request.');
    const label = field(form, 'label');
    if (LABEL_RE.test(label)) await deleteSource(env.DB, user.userId, label);
    return redirect('/', 303);
  }

  if (url.pathname === '/admin') {
    if (request.method !== 'GET') return textResponse(405, 'Method not allowed.');
    if (user.role !== 'admin') return textResponse(403, 'Admin only.');
    return adminPage(env, user, now, null, url.origin);
  }

  if (url.pathname === '/admin/invite' && request.method === 'POST') {
    if (user.role !== 'admin') return textResponse(403, 'Admin only.');

    const form = await readForm(request);
    if (!form) return textResponse(400, 'Bad request.');
    const uses = Number(field(form, 'uses'));
    const days = Number(field(form, 'days'));
    const code = generateCode();

    await createInvite(
      env.DB,
      code,
      Number.isInteger(uses) && uses > 0 ? uses : 1,
      now + (Number.isInteger(days) && days > 0 ? days : 7) * 86_400_000,
      user.userId,
    );
    return adminPage(env, user, now, code, url.origin);
  }

  if (url.pathname === '/admin/user' && request.method === 'POST') {
    if (user.role !== 'admin') return textResponse(403, 'Admin only.');

    const form = await readForm(request);
    if (!form) return textResponse(400, 'Bad request.');
    const userId = Number(field(form, 'user_id'));
    if (!Number.isInteger(userId)) return textResponse(400, 'Bad user id.');
    if (userId === user.userId) return textResponse(400, 'You cannot lock yourself.');

    await setUserActive(env.DB, userId, field(form, 'active') === '1' ? 1 : 0);
    return redirect('/admin', 303);
  }

  return textResponse(404, 'Not found.');
}
