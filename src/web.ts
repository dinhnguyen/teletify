import { generateCode, generateId, generateToken, hashToken } from './auth';
import {
  consumeLoginToken, createInvite, createSession, createSource, deleteSession, deleteSource,
  getSession, getSourceByLabel, getUser, listSeenChats, listSources, listUsers,
  recordSeenChat, rotateSource, setSourceDestination, setUserActive, updateStatus,
} from './db';
import { formatAge, formatNotification } from './format';
import { getChat, getMe, sendMessage } from './telegram';
import type { Env, SeenChat, Source, User } from './types';

const LABEL_RE = /^[A-Za-z0-9_-]{1,32}$/;
const LABEL_ERROR = 'Labels may contain letters, digits, underscore and hyphen, up to 32 characters.';
const DEST_ERROR = 'Chat id must look like -1001234567890.';
const CHAT_MISSING = 'The bot is not in that chat.';
const SESSION_COOKIE = 'sid';
const SESSION_SECONDS = 7 * 86_400;
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

const STYLES = `
  :root {
    --canvas: #f5faf6;
    --surface: #ffffff;
    --ink: #29353c;
    --muted: #6d767b;
    --primary: #2377d2;
    --on-primary: #ffffff;
    --hairline: #eaebec;
    --ring: rgba(0, 0, 0, 0.06);
    --highlight: #ffdc74;
    --green: #19874d;
    --red: #dd5942;
    --gutter: clamp(20px, 6vw, 92px);
    --radius-sheet: 11.43px;
    --radius-input: 7.62px;
    --radius-btn: 5.71px;
  }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body {
    margin: 0;
    background: var(--canvas);
    color: var(--ink);
    font-family: Inter, -apple-system, "Segoe UI", Roboto, sans-serif;
    font-size: 15.24px;
    line-height: 1.5;
    letter-spacing: -0.01875em;
    -webkit-font-smoothing: antialiased;
  }
  a { color: var(--primary); text-decoration: underline; text-underline-offset: 0.08em; text-decoration-thickness: max(1px, 0.07em); }
  .mono { font-family: ui-monospace, "JetBrains Mono", Menlo, monospace; letter-spacing: 0; }
  .guide .step-n {
    display: block; font-size: 13.33px; font-weight: 600; color: var(--primary);
    margin-bottom: 6px;
  }
  .guide .sheet p:last-child { margin-bottom: 0; }
  .guide pre.code {
    background: #f7f8f8; border-radius: var(--radius-input);
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.08);
    padding: 14px 16px; margin: 12px 0 0; overflow-x: auto;
    font-family: ui-monospace, "JetBrains Mono", Menlo, monospace;
    font-size: 13.33px; line-height: 1.6; letter-spacing: 0;
  }
  .guide code {
    font-family: ui-monospace, "JetBrains Mono", Menlo, monospace;
    font-size: 0.92em; letter-spacing: 0;
  }
  .guide h3 { font-size: 15.24px; font-weight: 600; margin: 22px 0 0; }
  .page { max-width: 860px; margin: 0 auto; padding: 0 var(--gutter); }
  .nav { display: flex; align-items: center; justify-content: space-between; height: 76px; }
  .wordmark { font-weight: 600; letter-spacing: -0.0225em; font-size: 19px; }
  .nav-links { display: flex; align-items: center; gap: 22.86px; font-size: 15.24px; }
  .nav-links a { color: var(--ink); text-decoration: none; }
  .nav-links a:hover { text-decoration: underline; }
  .nav-links form { margin: 0; }
  h1 {
    font-size: clamp(30px, 3.4vw, 41.9px);
    line-height: 1.15;
    font-weight: 600;
    letter-spacing: -0.0225em;
    margin: 46px 0 12px;
  }
  h2 {
    font-size: clamp(22px, 2.2vw, 26.7px);
    line-height: 1.3;
    font-weight: 600;
    letter-spacing: -0.0225em;
    margin: 0 0 8px;
  }
  .sub { color: var(--muted); margin: 0 0 30px; max-width: 56ch; }
  .sheet {
    background: var(--surface);
    border-radius: var(--radius-sheet);
    box-shadow:
      inset 0 0 0 1px var(--ring),
      0 1px 2px rgba(0, 0, 0, 0.04),
      0 2px 4px rgba(0, 0, 0, 0.04),
      0 4px 8px rgba(0, 0, 0, 0.04),
      0 8px 16px rgba(0, 0, 0, 0.04);
    padding: 30.48px;
    margin-bottom: 30.48px;
  }
  .btn {
    display: inline-flex; align-items: center; justify-content: center;
    font: inherit; font-size: 15.24px; font-weight: 500; letter-spacing: -0.01875em;
    height: 38px; padding: 0 14.48px; border-radius: var(--radius-btn);
    border: 0; cursor: pointer; text-decoration: none;
  }
  .btn-primary { background: var(--primary); color: var(--on-primary); }
  .btn-primary:hover { background: #1c68bb; }
  .btn-quiet { background: transparent; color: var(--ink); }
  .btn-quiet:hover { background: rgba(41, 53, 60, 0.05); }
  .link-btn {
    background: none; border: 0; padding: 0; font: inherit; font-size: 13.33px;
    color: var(--primary); text-decoration: underline; text-underline-offset: 0.08em; cursor: pointer;
  }
  .link-btn.danger { color: var(--red); }
  table { width: 100%; border-collapse: collapse; }
  .admin-users { padding: 18px 30px 2px; }
  .admin-users .micro { display: none; }
  th {
    text-align: left; font-size: 13.33px; font-weight: 600; color: var(--muted);
    padding: 0 12px 10px 0; border-bottom: 1px solid var(--hairline);
  }
  td { padding: 14px 12px 14px 0; border-bottom: 1px solid var(--hairline); vertical-align: middle; font-size: 15.24px; }
  tr:last-child td { border-bottom: 0; }
  .label { font-weight: 600; }
  .dest { color: var(--muted); }
  .status { white-space: nowrap; }
  .status .dot { display: inline-block; width: 8px; height: 8px; border-radius: 9999px; background: #c3c8cb; margin-right: 7px; vertical-align: 1px; }
  .status.ok .dot { background: var(--green); }
  .status.err .dot { background: var(--red); }
  .status.err { color: var(--red); }
  .row-actions { text-align: right; white-space: nowrap; }
  .row-actions a, .row-actions .link-btn { font-size: 13.33px; margin-left: 16px; }
  .row-actions a.danger { color: var(--red); }
  .row-actions form { display: inline; }
  .hint { color: var(--muted); font-size: 13.33px; margin: 18px 0 0; }
  .field { margin-bottom: 20px; }
  .field label { display: block; font-size: 13.33px; font-weight: 600; margin-bottom: 6px; }
  .field .help { color: var(--muted); font-size: 13.33px; margin-top: 5px; }
  input[type="text"], input[type="number"], select {
    width: 100%; font: inherit; font-size: 15.24px; color: var(--ink);
    background: var(--surface); border: 0; border-radius: var(--radius-input);
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.11);
    padding: 10px 12px; height: 42px;
  }
  input:focus, select:focus { outline: none; box-shadow: inset 0 0 0 2px var(--primary); }
  .form-row { display: flex; gap: 16px; }
  .form-row .field { flex: 1; }
  .form-row-end { align-items: flex-end; }
  .field-narrow { margin-bottom: 0; max-width: 150px; }
  .choices { border-radius: var(--radius-input); box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.11); overflow: hidden; }
  .choice { display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px; background: var(--surface); }
  .choice + .choice { border-top: 1px solid var(--hairline); }
  .choice input[type="radio"] { margin: 3px 0 0; accent-color: var(--primary); flex: none; }
  .choice label { cursor: pointer; display: block; }
  .choice .t { font-weight: 500; display: block; }
  .choice .d { color: var(--muted); font-size: 13.33px; display: block; margin-top: 1px; }
  .choice.selected { background: #eff5fc; }
  .choice .inline { display: flex; gap: 8px; margin-top: 9px; }
  .choice .inline input { width: auto; height: 36px; flex: 1 1 0; min-width: 0; }
  .choice .inline input[type="number"] { flex: 0 1 150px; }
  .choice select { height: 36px; margin-top: 9px; }
  .form-actions { display: flex; align-items: center; gap: 10px; margin-top: 26px; }
  .token-box {
    background: var(--surface); border-radius: var(--radius-input);
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.11);
    padding: 18px; margin: 18px 0 12px;
  }
  .token-box input.token {
    width: 100%; height: auto; border-radius: 0; box-shadow: none;
    background: var(--highlight); color: var(--ink);
    font-family: ui-monospace, "JetBrains Mono", Menlo, monospace;
    font-size: 15.24px; letter-spacing: 0; padding: 2px 5px;
  }
  .note {
    background: rgba(35, 119, 210, 0.075); border-radius: var(--radius-input);
    padding: 14px 16px; color: var(--ink); font-size: 15.24px; margin: 22px 0;
  }
  .note-error { background: rgba(221, 89, 66, 0.08); color: var(--red); }
  .empty { color: var(--muted); text-align: center; padding: 30px 0; }
  .pill { display: inline-block; font-size: 12.95px; font-weight: 600; letter-spacing: -0.01125em; padding: 3px 7px; border-radius: 2.67px; }
  .pill-admin { background: rgba(35, 119, 210, 0.125); color: var(--primary); }
  .pill-user { background: #f4f5f5; color: var(--muted); }
  .pill-locked { background: rgba(221, 89, 66, 0.1); color: var(--red); }
  .center { max-width: 430px; margin: 90px auto; text-align: center; }
  .center p { color: var(--muted); margin: 0 0 24px; }
  @media (max-width: 620px) {
    .sheet { padding: 20px; }
    .nav { height: 64px; }
    .nav-links { gap: 14px; }
    table, thead, tbody, tr, td, th { display: block; }
    thead { display: none; }
    tr { border-bottom: 1px solid var(--hairline); padding: 14px 0; }
    tr:last-child { border-bottom: 0; }
    td { border: 0; padding: 2px 0; }
    td[data-label]::before {
      content: attr(data-label);
      display: block;
      font-size: 12.19px;
      font-weight: 600;
      color: var(--muted);
      margin-bottom: 2px;
    }
    td.row-actions::before { display: none; }
    .row-actions { text-align: left; margin-top: 8px; }
    .row-actions a, .row-actions .link-btn { margin: 0 16px 0 0; }
    .admin-users { padding: 0; }
    .admin-users table, .admin-users tbody, .admin-users td { display: block; }
    .admin-users tr {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-areas:
        "name role"
        "id status"
        "actions actions";
      align-items: center;
      gap: 8px 12px;
      padding: 13px 20px;
    }
    .admin-users td { padding: 0; }
    .admin-users .micro {
      display: block;
      margin-bottom: 1px;
      color: var(--muted);
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    .admin-users .user-name { grid-area: name; font-weight: 600; }
    .admin-users .user-id { grid-area: id; color: var(--muted); font-size: 13.33px; }
    .admin-users .user-role { grid-area: role; justify-self: end; }
    .admin-users .user-status { grid-area: status; justify-self: end; }
    .admin-users .row-actions { grid-area: actions; margin-top: 7px; }
    .admin-users td[data-label]::before { display: none; }
    .form-row { flex-direction: column; gap: 16px; }
    .form-row-end { align-items: stretch; }
    .form-row .btn { width: 100%; }
    .field-narrow { max-width: none; }
  }
`;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function page(title: string, user: User | null, body: string, status = 200): Response {
  const links = user
    ? [
      '<a href="/">Sources</a>',
      user.role === 'admin' ? '<a href="/admin">Admin</a>' : '',
      '<form method="post" action="/logout"><button class="link-btn" type="submit">Sign out</button></form>',
    ].join('')
    : '';

  const copyScript = body.includes('data-copy') ? `
<script>
  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-copy]');
    if (!button) return;
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = 'Copied.';
    } catch {
      button.textContent = 'Select the value above.';
    }
  });
</script>` : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} - Teletify</title>
<style>${STYLES}</style>
</head>
<body>
<div class="page">
  <nav class="nav"><div class="wordmark">Teletify</div><div class="nav-links">${links}</div></nav>
  ${body}
</div>${copyScript}
</body>
</html>`;

  return new Response(html, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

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
        <form method="post" action="/rotate"><input type="hidden" name="label" value="${escapeHtml(s.label)}"><button class="link-btn" type="submit">Rotate</button></form>
        <form method="post" action="/delete"><input type="hidden" name="label" value="${escapeHtml(s.label)}"><button class="link-btn danger" type="submit">Delete</button></form>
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
            ${choice('manual', 'dest-manual', 'Another chat', 'Paste a chat id. The bot must already be a member.',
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

    const chat = await getChat(env, values.chatId);
    if (!chat.ok) {
      return { ok: false, error: CHAT_MISSING };
    }

    await recordSeenChat(env.DB, user.userId, values.chatId, thread ?? 0, chat.title ?? null, chat.type ?? 'unknown', now);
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

function handleGuide(url: URL): Response {
  const rawBot = url.searchParams.get('bot');
  const rawCode = url.searchParams.get('code');
  const bot = rawBot && /^[A-Za-z0-9_]{2,29}bot$/i.test(rawBot) ? rawBot : null;
  const code = rawCode && /^[A-Z0-9]{8}$/.test(rawCode) ? rawCode : null;
  const base = escapeHtml(url.origin);
  const handle = bot ? `@${escapeHtml(bot)}` : 'the Teletify bot';
  const start = `/start ${code ?? 'YOUR_INVITE_CODE'}`;
  const open = bot
    ? `<p style="margin-top:16px"><a class="btn btn-primary" href="https://t.me/${bot}${code ? `?start=${code}` : ''}">Open ${handle} in Telegram</a></p>`
    : '';

  return page('How to use Teletify', null, `
    <div class="guide">
      <h1>How to use Teletify</h1>
      <p class="sub">Teletify turns an HTTP request into a Telegram message. A source is a named endpoint with its own token. Your script posts text to it, and Teletify delivers that text to a chat.</p>

      <div class="sheet">
        <span class="step-n">Step 1</span>
        <h2>Activate your invite</h2>
        <p>Open a private chat with ${handle} and send ${code ? 'this invite code:' : 'your invite code:'}</p>
        <pre class="code">${start}</pre>
        ${open}
        <p class="hint">Each code works once. If the bot replies "Code not usable", the code has expired or was already used. Ask whoever invited you for a new one.</p>
      </div>

      <div class="sheet">
        <span class="step-n">Step 2</span>
        <h2>Create a source</h2>
        <p>In the chat that should receive notifications, send:</p>
        <pre class="code">/route here alerts</pre>
        <p>This creates a source called <code>alerts</code> and binds it to this chat. To send to another chat or a forum topic, use its id:</p>
        <pre class="code">/route set alerts -1001234567890:7</pre>
        <p>Send <code>/id</code> in the target chat to read the chat id and topic id. Labels may contain letters, digits, underscore and hyphen, up to 32 characters.</p>
        <p class="hint">The token arrives in your private chat with the bot, even when you create the source in a group. It is shown once, with Copy and Delete buttons. Store it somewhere safe.</p>
      </div>

      <div class="sheet">
        <span class="step-n">Step 3</span>
        <h2>Send your first notification</h2>
        <p>POST plain text to <code>${base}/ingest</code> with the source token in a header:</p>
        <pre class="code">curl -X POST ${base}/ingest \\
  -H "X-Source-Token: src_your_token" \\
  -H "Content-Type: text/plain; charset=utf-8" \\
  --data "Deploy finished in 42 seconds"</pre>
        <p>A successful request returns <code>{"ok":true}</code>. The chat receives:</p>
        <pre class="code">[alerts] Deploy finished in 42 seconds</pre>
        <p>For group destinations the label is prefixed with your first name, for example <code>[Hung/alerts]</code>, so members can tell sources apart.</p>
      </div>

      <div class="sheet">
        <span class="step-n">Step 4</span>
        <h2>Format the message</h2>
        <p>Send <code>X-Parse-Mode: html</code> to use Telegram's HTML subset:</p>
        <pre class="code">curl -X POST ${base}/ingest \\
  -H "X-Source-Token: src_your_token" \\
  -H "X-Parse-Mode: html" \\
  --data "&lt;b&gt;Deploy&lt;/b&gt; finished in &lt;code&gt;42s&lt;/code&gt;"</pre>
        <p>Common tags: <code>&lt;b&gt;</code>, <code>&lt;i&gt;</code>, <code>&lt;code&gt;</code>, <code>&lt;pre&gt;</code> and <code>&lt;a href="..."&gt;</code>. If Telegram cannot parse the markup, Teletify retries the same message as plain text.</p>
      </div>

      <div class="sheet">
        <span class="step-n">Examples</span>
        <h2>Send from your stack</h2>
        <p>The endpoint and headers are the same everywhere. Keep the token in an environment variable or secret store, never in code or a repository.</p>

        <h3>Shell function</h3>
        <pre class="code">notify() {
  curl -sS -X POST "${base}/ingest" \\
    -H "X-Source-Token: \$TELETIFY_TOKEN" \\
    --data-binary "$1"
}</pre>

        <h3>Node 18+</h3>
        <pre class="code">await fetch("${base}/ingest", {
  method: "POST",
  headers: {
    "X-Source-Token": process.env.TELETIFY_TOKEN,
    "Content-Type": "text/plain; charset=utf-8",
  },
  body: text,
});</pre>

        <h3>Python</h3>
        <pre class="code">import os
import requests

requests.post(
    "${base}/ingest",
    headers={"X-Source-Token": os.environ["TELETIFY_TOKEN"]},
    data=text.encode("utf-8"),
    timeout=10,
)</pre>

        <h3>GitHub Actions</h3>
        <pre class="code">- name: Notify Teletify
  env:
    TELETIFY_TOKEN: \${{ secrets.TELETIFY_TOKEN }}
  run: |
    curl -fsS -X POST "${base}/ingest" \\
      -H "X-Source-Token: \$TELETIFY_TOKEN" \\
      --data-binary "Deploy finished: \${{ github.sha }}"</pre>

        <h3>Webhook senders</h3>
        <p>Teletify accepts plain text, not third-party webhook payloads. If a provider posts JSON or signs its requests, add a small relay that verifies the signature, extracts the fields you need, and calls <code>/ingest</code>. Keep the token on the relay, never in the provider's webhook settings.</p>
      </div>

      <div class="sheet">
        <span class="step-n">Reference</span>
        <h2>Commands</h2>
        <table>
          <thead><tr><th>Command</th><th>What it does</th></tr></thead>
          <tbody>
            <tr><td class="mono">/start &lt;code&gt;</td><td>Activate your account with an invite code.</td></tr>
            <tr><td class="mono">/route here &lt;label&gt;</td><td>Create a source in the current chat, or bind an unrouted source to it.</td></tr>
            <tr><td class="mono">/route set &lt;label&gt; &lt;chat_id&gt;[:topic]</td><td>Create a source or move it to another chat or topic.</td></tr>
            <tr><td class="mono">/route list</td><td>List your sources and their destinations.</td></tr>
            <tr><td class="mono">/route rotate &lt;label&gt;</td><td>Issue a new token. The old token stops working immediately.</td></tr>
            <tr><td class="mono">/route del &lt;label&gt;</td><td>Delete a source.</td></tr>
            <tr><td class="mono">/status</td><td>Show the last delivery for each source.</td></tr>
            <tr><td class="mono">/id</td><td>Show the current chat and topic id.</td></tr>
            <tr><td class="mono">/login</td><td>Send a one-time link to the web app, valid for five minutes.</td></tr>
            <tr><td class="mono">/help</td><td>Show the command list.</td></tr>
          </tbody>
        </table>
        <p class="hint">You can also manage sources in the web app. Send <code>/login</code> to the bot in a private chat and open the link it sends.</p>
      </div>

      <div class="sheet">
        <span class="step-n">Troubleshooting</span>
        <h2>When a request fails</h2>
        <table>
          <thead><tr><th>Status</th><th>Meaning</th></tr></thead>
          <tbody>
            <tr><td class="mono">200</td><td>Delivered to Telegram.</td></tr>
            <tr><td class="mono">400</td><td>Empty body, or <code>X-Parse-Mode</code> is not <code>plain</code> or <code>html</code>.</td></tr>
            <tr><td class="mono">401</td><td>Token missing or not recognised. Check for a typo, or rotate the source if the token leaked.</td></tr>
            <tr><td class="mono">409</td><td>The source has no destination yet. Route it with <code>/route set</code>.</td></tr>
            <tr><td class="mono">502</td><td>Telegram rejected the message. Run <code>/status</code> for the last error.</td></tr>
          </tbody>
        </table>
        <p class="hint">Messages longer than 4,000 characters are truncated. Teletify stores only a hash of each token, so a lost token cannot be shown again. Rotate it instead.</p>
      </div>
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

function handleLogin(url: URL): Response {
  const id = url.searchParams.get('t');
  if (!id) return expiredLink();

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
    return handleGuide(url);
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
