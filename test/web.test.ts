import { env, SELF } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateId, hashToken } from '../src/auth';
import {
  createLoginToken, createSource, createUserIfAbsent, findSourceByToken,
  getSourceByLabel, recordSeenChat,
} from '../src/db';
import { resetDb } from './helpers';

let telegram: Array<{ status: number; body: unknown }> = [];
let telegramUrls: string[] = [];

beforeEach(async () => {
  await resetDb();
  telegram = [];
  telegramUrls = [];
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    telegramUrls.push(String(input));
    const next = telegram.shift();
    if (!next) throw new Error('unexpected telegram call');
    return Response.json(next.body, { status: next.status });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  expect(telegram).toHaveLength(0);
});

function allowPosting(): void {
  telegram.push({ status: 200, body: { ok: true, result: { type: 'supergroup' } } });
  telegram.push({ status: 200, body: { ok: true, result: { status: 'member' } } });
}

async function login(userId = 42): Promise<string> {
  const id = generateId();
  await createLoginToken(env.DB, id, userId, 9_999_999_999_999);
  const res = await post(null, '/login', { t: id });
  expect(res.status).toBe(302);
  const set = res.headers.get('Set-Cookie') ?? '';
  const sid = set.match(/sid=([^;]+)/);
  return `sid=${sid![1]}`;
}

function get(cookie: string | null, path: string): Promise<Response> {
  const headers: Record<string, string> = {};
  if (cookie) headers.Cookie = cookie;
  return SELF.fetch(`http://example.com${path}`, { headers, redirect: 'manual' });
}

function post(cookie: string | null, path: string, fields: Record<string, string>): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
  if (cookie) headers.Cookie = cookie;
  return SELF.fetch(`http://example.com${path}`, {
    method: 'POST',
    headers,
    body: new URLSearchParams(fields),
    redirect: 'manual',
  });
}

describe('login', () => {
  it('confirms on GET and signs in on POST', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);

    const anonymous = await get(null, '/');
    expect(anonymous.status).toBe(302);
    expect(anonymous.headers.get('Location')).toBe('/login');

    const signedOut = await get(null, '/login');
    expect(signedOut.status).toBe(200);
    expect(await signedOut.text()).not.toContain('Link expired');

    const id = generateId();
    await createLoginToken(env.DB, id, 42, 9_999_999_999_999);

    // A link preview can fetch the GET without signing anyone in.
    const confirm = await get(null, `/login?t=${id}`);
    expect(confirm.status).toBe(200);
    const form = await confirm.text();
    expect(form).toContain('Log in');
    expect(form).toContain(`action="/login"`);
    expect(form).toContain(`name="t" value="${id}"`);

    const res = await post(null, '/login', { t: id });

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/');
    const set = res.headers.get('Set-Cookie') ?? '';
    expect(set).toContain('HttpOnly');
    expect(set).toContain('Secure');
    expect(set).toContain('SameSite=Lax');
    expect(set).toContain('Max-Age=604800');
    const sid = set.match(/sid=([^;]+)/)![1];

    const dashboard = await get(`sid=${sid}`, '/');
    expect(dashboard.status).toBe(200);
    expect(dashboard.headers.get('Cache-Control')).toBe('no-store');
    expect(dashboard.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(dashboard.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(dashboard.headers.get('X-Robots-Tag')).toContain('noindex');
    expect(dashboard.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(await dashboard.text()).toContain('Your sources');

    const reuse = await post(null, '/login', { t: id });
    expect(reuse.status).toBe(400);
    expect(await reuse.text()).toContain('Link expired.');

    const out = await post(`sid=${sid}`, '/logout', {});
    expect(out.status).toBe(303);
    expect(out.headers.get('Set-Cookie')).toContain('Max-Age=0');
    expect((await get(`sid=${sid}`, '/')).status).toBe(302);
  });
});

describe('source creation', () => {
  it('creates from a seen chat and never shows the token again', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await recordSeenChat(env.DB, 42, '-1001', 12, 'Backup crew', 'supergroup', 1);
    const cookie = await login();

    allowPosting();
    const res = await post(cookie, '/sources/new', { label: 'backup', mode: 'seen', seen: '-1001:12' });

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const html = await res.text();
    expect(html).toContain('Source created');
    expect(html).toContain('Shown only once.');
    const token = html.match(/src_[A-Za-z0-9]{32}/)![0];

    const source = await getSourceByLabel(env.DB, 42, 'backup');
    expect(source).toMatchObject({ chatId: '-1001', threadId: 12 });
    expect(source!.tokenHash).toBe(await hashToken(token));

    const dashboard = await get(cookie, '/');
    expect(await dashboard.text()).not.toContain(token);
  });

  it('validates a manual chat with getChat and records it', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    const cookie = await login();

    telegram.push({ status: 200, body: { ok: true, result: { title: 'Crew', type: 'supergroup' } } });
    telegram.push({ status: 200, body: { ok: true, result: { status: 'member' } } });
    const ok = await post(cookie, '/sources/new', {
      label: 'backup', mode: 'manual', chat_id: '-1001', thread_id: '7',
    });

    expect(ok.status).toBe(200);
    expect(telegramUrls[0]).toBe('https://api.telegram.org/bottest-token/getChat');
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toMatchObject({ chatId: '-1001', threadId: 7 });

    telegram.push({ status: 400, body: { ok: false, description: 'Bad Request: chat not found' } });
    const bad = await post(cookie, '/sources/new', {
      label: 'other', mode: 'manual', chat_id: '-9999',
    });

    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain('The bot must be in that chat and you must be able to post there.');
    expect(await getSourceByLabel(env.DB, 42, 'other')).toBeNull();

    telegram.push({ status: 200, body: { ok: true, result: { title: 'Private crew', type: 'supergroup' } } });
    telegram.push({ status: 200, body: { ok: true, result: { status: 'left' } } });
    const outsider = await post(cookie, '/sources/new', {
      label: 'other', mode: 'manual', chat_id: '-2002',
    });

    expect(outsider.status).toBe(400);
    expect(await outsider.text()).not.toContain('Private crew');
    expect(await getSourceByLabel(env.DB, 42, 'other')).toBeNull();
  });

  it('rejects a seen chat the user can no longer post in', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await recordSeenChat(env.DB, 42, '-1001', 0, 'Crew', 'supergroup', Date.now());
    const cookie = await login();

    telegram.push({ status: 200, body: { ok: true, result: { type: 'supergroup' } } });
    telegram.push({ status: 200, body: { ok: true, result: { status: 'left' } } });
    const res = await post(cookie, '/sources/new', { label: 'backup', mode: 'seen', seen: '-1001:0' });

    expect(res.status).toBe(400);
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toBeNull();
  });

  it('does not extend recent activity when a hidden member list is accepted', async () => {
    const seenAt = Date.now() - 86_400_000;
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await recordSeenChat(env.DB, 42, '-1001', 0, 'Crew', 'supergroup', seenAt);
    const cookie = await login();

    telegram.push({ status: 200, body: { ok: true, result: { title: 'Crew', type: 'supergroup' } } });
    telegram.push({ status: 400, body: { ok: false, description: 'Bad Request: member list is inaccessible' } });
    const res = await post(cookie, '/sources/new', {
      label: 'backup', mode: 'manual', chat_id: '-1001', thread_id: '7',
    });

    expect(res.status).toBe(200);
    expect(await env.DB.prepare('SELECT MAX(updated_at) AS at FROM seen_chats').first()).toEqual({ at: seenAt });
  });

  it('rejects another user private chat as a manual destination', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await createUserIfAbsent(env.DB, 43, 'Other', 'user', 0);
    const cookie = await login();

    const res = await post(cookie, '/sources/new', {
      label: 'spam', mode: 'manual', chat_id: '43',
    });

    expect(res.status).toBe(400);
    expect(await res.text()).toContain('You can only route to your own DM or to a group chat.');
    expect(await getSourceByLabel(env.DB, 42, 'spam')).toBeNull();

    const dmTopic = await post(cookie, '/sources/new', {
      label: 'spam', mode: 'manual', chat_id: '42', thread_id: '7',
    });
    expect(dmTopic.status).toBe(400);
    expect(await dmTopic.text()).toContain('A topic id is only valid for a group chat.');

    telegram.push({ status: 200, body: { ok: true, result: { type: 'private' } } });
    const own = await post(cookie, '/sources/new', {
      label: 'spam', mode: 'manual', chat_id: '42',
    });
    expect(own.status).toBe(200);
    expect(await getSourceByLabel(env.DB, 42, 'spam')).toMatchObject({ chatId: '42' });
  });

  it('returns 400 for a non-form body', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    const cookie = await login();

    const res = await SELF.fetch('http://example.com/sources/new', {
      method: 'POST',
      headers: { Cookie: cookie, 'content-type': 'application/json' },
      body: '{}',
      redirect: 'manual',
    });

    expect(res.status).toBe(400);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM sources').first()).toEqual({ n: 0 });
  });

  it('creates an unrouted source with mode later', async () => {    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    const cookie = await login();

    const res = await post(cookie, '/sources/new', { label: 'alerts', mode: 'later' });

    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Not routed yet');
    expect(await getSourceByLabel(env.DB, 42, 'alerts')).toMatchObject({ chatId: null, threadId: null });
  });

  it('re-renders the form on a duplicate label and escapes it', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-100', threadId: null, createdAt: 0,
    });
    const cookie = await login();

    const duplicate = await post(cookie, '/sources/new', { label: 'backup', mode: 'later' });
    expect(duplicate.status).toBe(400);
    const html = await duplicate.text();
    expect(html).toContain('Label backup already exists.');
    expect(html).toContain('value="backup"');

    const invalid = await post(cookie, '/sources/new', { label: '<b>', mode: 'later' });
    expect(invalid.status).toBe(400);
    expect(await invalid.text()).toContain('&lt;b&gt;');
  });

  it('shows only the caller seen chats and rejects a foreign chat', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await createUserIfAbsent(env.DB, 43, 'Other', 'user', 0);
    await recordSeenChat(env.DB, 42, '-1001', 0, 'Mine', 'group', 1);
    await recordSeenChat(env.DB, 43, '-2002', 0, 'Theirs', 'group', 1);
    const cookie = await login();

    const page = await get(cookie, '/sources/new');
    const html = await page.text();
    expect(html).toContain('Mine');
    expect(html).not.toContain('Theirs');

    const foreign = await post(cookie, '/sources/new', { label: 'x', mode: 'seen', seen: '-2002:0' });
    expect(foreign.status).toBe(400);
  });
});

describe('rotate and delete', () => {
  it('scopes both actions to the owner', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await createUserIfAbsent(env.DB, 43, 'Other', 'user', 0);
    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-100', threadId: null, createdAt: 0,
    });
    await createSource(env.DB, {
      userId: 43, label: 'cv', tokenHash: 'h2', chatId: '43', threadId: null, createdAt: 0,
    });
    const cookie = await login();

    const dashboard = await (await get(cookie, '/')).text();
    expect(dashboard).toContain("return confirm('Rotate backup?");
    expect(dashboard).toContain("return confirm('Delete backup?");

    const rotated = await post(cookie, '/rotate', { label: 'backup' });
    expect(rotated.status).toBe(200);
    expect(rotated.headers.get('Cache-Control')).toBe('no-store');
    const token = (await rotated.text()).match(/src_[A-Za-z0-9]{32}/)![0];
    expect(await findSourceByToken(env.DB, 'h1')).toBeNull();
    expect(await findSourceByToken(env.DB, await hashToken(token))).toMatchObject({ label: 'backup' });
    expect(await findSourceByToken(env.DB, 'h2')).not.toBeNull();

    const deleted = await post(cookie, '/delete', { label: 'backup' });
    expect(deleted.status).toBe(303);
    expect(deleted.headers.get('Location')).toBe('/');
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toBeNull();
    expect(await getSourceByLabel(env.DB, 43, 'cv')).not.toBeNull();
  });
});

describe('test send', () => {
  it('sends a test message and records the result', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: 'h1', chatId: '42', threadId: null, createdAt: 0,
    });
    const cookie = await login();
    telegram.push({ status: 200, body: { ok: true, result: { message_id: 1 } } });

    const res = await post(cookie, '/test', { label: 'backup' });

    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/?test=ok');
    expect(telegramUrls[0]).toBe('https://api.telegram.org/bottest-token/sendMessage');
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toMatchObject({ lastOk: 1, lastCode: 200 });
  });

  it('rejects an unrouted source', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: 'h1', chatId: null, threadId: null, createdAt: 0,
    });
    const cookie = await login();

    const res = await post(cookie, '/test', { label: 'backup' });

    expect(res.status).toBe(409);
    expect(telegram).toHaveLength(0);
  });
});

describe('edit destination', () => {
  it('shows the current destination and updates it', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await recordSeenChat(env.DB, 42, '-1001', 0, 'Mine', 'group', 1);
    await recordSeenChat(env.DB, 42, '-2002', 7, 'Other', 'supergroup', 2);
    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-1001', threadId: null, createdAt: 0,
    });
    const cookie = await login();

    const page = await get(cookie, '/sources/edit?label=backup');
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('Edit destination');
    expect(html).toContain('name="label" value="backup"');
    expect(html).toContain('Mine');

    allowPosting();
    const res = await post(cookie, '/sources/edit', {
      label: 'backup', mode: 'seen', seen: '-2002:7',
    });

    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/?edit=ok');
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toMatchObject({
      chatId: '-2002',
      threadId: 7,
    });
  });

  it('clears a destination with later', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await createSource(env.DB, {
      userId: 42, label: 'backup', tokenHash: 'h1', chatId: '-100', threadId: null, createdAt: 0,
    });
    const cookie = await login();

    const res = await post(cookie, '/sources/edit', { label: 'backup', mode: 'later' });

    expect(res.status).toBe(303);
    expect(await getSourceByLabel(env.DB, 42, 'backup')).toMatchObject({
      chatId: null,
      threadId: null,
    });
  });
});

describe('admin', () => {
  it('shows the admin link without a mobile-only class', async () => {
    await createUserIfAbsent(env.DB, 100, 'Admin', 'admin', 0);

    const adminCookie = await login(100);
    const page = await get(adminCookie, '/');

    expect(await page.text()).toContain('<a href="/admin">Admin</a>');
  });

  it('rejects non-admins and lets admins invite and lock', async () => {
    await createUserIfAbsent(env.DB, 42, 'Hung', 'user', 0);
    await createUserIfAbsent(env.DB, 100, 'Admin', 'admin', 0);

    const userCookie = await login(42);
    expect((await get(userCookie, '/admin')).status).toBe(403);

    const adminCookie = await login(100);
    const page = await get(adminCookie, '/admin');
    expect(page.status).toBe(200);
    expect(page.headers.get('Cache-Control')).toBe('no-store');

    const html = await page.text();
    expect(html).toContain('Invite a user');
    expect(html).toContain('class="form-row form-row-end"');
    expect(html).toContain('class="admin-users"');
    expect(html).toContain('user-role');
    expect(html).toContain('<span class="micro">Name</span>');
    expect(html).toContain('<span class="micro">Telegram id</span>');
    expect(html).toContain('data-label="Telegram id"');
    expect(html).toContain('data-label="Role"');
    expect(html).not.toContain('style="align-items:flex-end"');
    expect(html).not.toContain('max-width:150px');

    telegram.push({ status: 200, body: { ok: true, result: { username: 'TeletifyBot' } } });
    const invite = await post(adminCookie, '/admin/invite', { uses: '2', days: '3' });
    expect(invite.status).toBe(200);
    const inviteHtml = await invite.text();
    expect(inviteHtml).toMatch(/Invite code <span class="mono">[A-Z0-9]{8}<\/span>/);
    expect(inviteHtml).toContain('/guide?code=');
    expect(inviteHtml).toContain('bot=TeletifyBot');
    expect(inviteHtml).toContain('Copy guide link');
    expect(await env.DB.prepare('SELECT uses_left, expires_at FROM invites').first())
      .toMatchObject({ uses_left: 2 });

    const lock = await post(adminCookie, '/admin/user', { user_id: '42', active: '0' });
    expect(lock.status).toBe(303);

    const after = await get(userCookie, '/');
    expect(after.status).toBe(302);
    expect(after.headers.get('Location')).toBe('/login');
  });
});

describe('guide', () => {
  it('serves the integration guide without a session', async () => {
    const res = await get(null, '/guide');

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');

    const html = await res.text();
    expect(html).toContain('How to use Teletify');
    expect(html).toContain('/start');
    expect(html).toContain('/route rotate');
    expect(html).toContain('X-Source-Token');
    expect(html).toContain('http://example.com/ingest');
    expect(html).toContain('409');
    expect(html).toContain('Shell function');
    expect(html).toContain('Python');
    expect(html).toContain('GitHub Actions');
  });

  it('shows the bot and invite code from the link', async () => {
    telegram.push({ status: 200, body: { ok: true, result: { username: 'TeletifyBot' } } });
    const res = await get(null, '/guide?bot=TeletifyBot&code=ABC12345');

    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('@TeletifyBot');
    expect(html).toContain('/start ABC12345');
    expect(html).toContain('https://t.me/TeletifyBot?start=ABC12345');
  });

  it('ignores a bot that is not this one', async () => {
    telegram.push({ status: 200, body: { ok: true, result: { username: 'TeletifyBot' } } });
    const html = await (await get(null, '/guide?bot=evil_bot&code=ABC12345')).text();

    expect(html).not.toContain('evil_bot');
    expect(html).toContain('/start ABC12345');
  });

  it('ignores malformed invite parameters', async () => {
    const res = await get(null, '/guide?bot=%22%3E%3Cscript%3E&code=bad');

    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('<script>');
    expect(html).toContain('/start YOUR_INVITE_CODE');
  });
});
