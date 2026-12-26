# PRD: Teletify, Telegram notifications through a Cloudflare Worker

Dec 12, 2026 · @Dinh Nguyen

## Goals and scope

Build one notification pipeline: every source sends a message to a single Telegram bot through the Worker API, and one Cloudflare Worker is the only entry point.

- Receive messages from any source calling the API (server jobs, apps, webhooks, third-party services) and deliver them to multiple Telegram groups and topics.
- Manage sources and destinations with Telegram commands. The web UI creates sources too, which makes the token easy to copy into a job.
- Check the latest delivery status per source with `/status`.

Out of scope: file sending, a retry queue inside the Worker, multiple Telegram bots.

## Context and users

At first only the server owner used the system. It later opened to about 10 people sharing one bot. The Linux server runs scheduled background jobs (cron), including backups and CV processing. Today there is no way to get job results or events from other services on a phone short of reading logs.

- One admin manages accounts. About 10 users, each with a few sources; one group can receive messages from several people.
- New users join with an invite code the admin creates from Telegram or the web admin page. The web page also returns a copyable guide link.
- Each user can only view and edit their own sources. The admin cannot read or edit other users' sources; the admin only manages accounts and invite codes. This is stated in the user guide.
- Users must press Start before receiving messages or using commands.
- Some groups have Topics enabled.

## Architecture

Every source sends `POST /ingest` with its own token. The Worker hashes the token, looks up the `sources` table joined with `users` in D1 to find the user and destination, then calls Telegram `sendMessage`. The reverse direction goes through the bot webhook. The Worker also serves the management web UI. D1 is Cloudflare's SQLite, bound to the Worker as `DB`.

## Functional requirements: accounts

- The admin runs `/invite [uses] [days]`. Defaults: 1 use, 7 days.
- A new user runs `/start <code>` in a private chat. The Worker checks the code is valid and has uses left, writes the `users` row with `first_name` from Telegram, then decrements the invite.
- Bad, expired, or exhausted codes all return the same rejection message.
- The admin can lock a user by setting `active = 0`. A locked user cannot run commands and their sources stop sending.

## Functional requirements: sending

- Sources call `POST /ingest` with header `X-Source-Token`; the body is the message.
- Token format is `src_` plus 32 random characters. The Worker hashes `sha256(token)` and looks up `sources` joined with `users` where `active = 1`.
- Missing token, unknown token, revoked token, and locked user all return 401 with the same body, never revealing which source exists.
- A source created without a destination returns 409 `{ "error": "not_routed" }` and sends nothing. `/route here` or `/route set` gives it a destination.
- Content is plain text by default. A source can opt into Telegram HTML with `X-Parse-Mode: HTML`; only `HTML` is accepted, any other value returns 400 `{ "error": "parse_mode" }`. Callers escape `&`, `<`, `>`. If Telegram rejects the entities, the Worker retries once without `parse_mode` so a formatting bug never loses the message. The message is prefixed `[label]` when `chat_id` is positive and equals the source's `user_id` (the owner's private chat), and `[first_name/label]` otherwise. Content is capped at 4000 characters.
- Success returns 200; a Telegram failure returns 502.
- After calling Telegram, the Worker updates `last_at`, `last_ok`, `last_code`, `last_error` on the source row. This is best-effort: a write failure is ignored and the response is unchanged.
- V1 sends text only. Longer content is truncated, not sent as a file. File sending comes later through a public URL so bytes never pass through the Worker.

## Functional requirements: Telegram commands and source management

- `/route here <label>`: sent in the chat or topic that should receive messages. Creates the source with `chat_id` and `message_thread_id` from the command message and returns a token. If the label already exists and has no destination, it binds the existing source instead and issues no new token. If the label is routed elsewhere, it reports that the label already exists.
- `/route set <label> <chat_id>[:thread_id]`: creates the source at that destination, or moves an existing source there. Moving keeps the token. The chat must be the sender's own DM or a group/channel the sender can post in.
- `/id`: replies with the current `chat_id` and topic id, for the manual path.
- `/route del <label>`: deletes the source and revokes its token.
- `/route rotate <label>`: issues a new token, the old one stops working immediately, destination and status are kept. The web UI offers the same action.
- `/route list`: lists the caller's sources, never the token.
- `/status`: latest delivery status per source, see below.
- Commands only run when `from.id` is an active user in `users`. `/invite` and account commands are admin only.
- Commands in groups: the bot deletes the command message after handling it when it has permission. The token is never shown in the group; the bot sends it to the caller's private chat. If the caller has not pressed Start, the bot reports an error, undoes the token change, and leaves the command message.

### `/status`

One line per source with the label, age of the last send, and result:

```
backup | 2 minutes ago | ok
cv | 3 hours ago | error 403: Forbidden: bot was kicked from the group chat
```

- One `SELECT label, last_at, last_ok, last_code, last_error FROM sources WHERE user_id = ?`.
- A source with no destination is listed as `backup | not routed`.
- `last_*` is written after each `/ingest`, on the same row as the source, so rotating the token keeps the status.
- This is delivery status, not job status. If a job never runs, nothing is written and the age keeps growing; that is the only signal.

## Functional requirements: web UI

- The Worker serves a page for the signed-in user to view sources, create sources, edit destinations, send a test message, rotate tokens, delete sources, and view status. The admin also gets a page to create invite codes and lock users.
- Creating a source asks for a label and a destination. The destination is one of: a chat the bot has seen (recorded per user), a chat id typed by hand (checked with `getChat`), or "set later in Telegram". The web UI can change or clear a destination later, and the bot commands remain available.
- A source can target only its owner's private chat or a group/channel (a negative chat id). A hand-typed or `/route set` destination that is another person's private chat is rejected, so one user cannot post into another user's DM. For a group or channel, the Worker checks with `getChat` and `getChatMember` that the user can post there: channels need an owner or an admin with post rights, and muted members are rejected. If a group hides its member list, the user must have sent a message the bot saw there in the last 7 days. Any other Telegram error rejects the destination. The check runs when a destination is set, not on every send.
- The token is shown exactly once, in the response to the create or rotate request, on a page served with `Cache-Control: no-store`. It is never shown again afterward.
- Sign in with `/login` in the bot's private chat: the bot sends a one-time link that expires in 5 minutes. The link becomes a session cookie `HttpOnly`, `Secure`, valid for 7 days.
- There is no password login.

## Data in D1

All state lives in one D1 database, declared by migrations:

```sql
CREATE TABLE users (
  user_id     INTEGER PRIMARY KEY,
  role        TEXT NOT NULL DEFAULT 'user',
  active      INTEGER NOT NULL DEFAULT 1,
  first_name  TEXT NOT NULL,
  joined_at   INTEGER NOT NULL
);

CREATE TABLE invites (
  code       TEXT PRIMARY KEY,
  uses_left  INTEGER NOT NULL,
  expires_at INTEGER,
  created_by INTEGER NOT NULL
);

CREATE TABLE sources (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(user_id),
  label       TEXT NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  chat_id     TEXT,
  thread_id   INTEGER,
  created_at  INTEGER NOT NULL,
  last_at     INTEGER,
  last_ok     INTEGER,
  last_code   INTEGER,
  last_error  TEXT,
  UNIQUE (user_id, label)
);

CREATE TABLE seen_chats (
  user_id    INTEGER NOT NULL,
  chat_id    TEXT NOT NULL,
  thread_id  INTEGER NOT NULL DEFAULT 0,
  title      TEXT,
  type       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, chat_id, thread_id)
);

CREATE TABLE login_tokens (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
```

- The login link is a `login_tokens` row, removed by `DELETE ... RETURNING` on use, so it works once. The signed-in session is a `sessions` row valid for 7 days.
- `token_hash` has a unique index, so every send is a key lookup, not a table scan.
- The latest delivery status sits on the `sources` row itself, so `/status` is one SELECT.
- `sources.chat_id` is NULL until the source is routed. `POST /ingest` returns 409 for such a row.
- `seen_chats` is written from every message update sent by an active user, keyed by the user who sent it, so the web picker lists only chats that user has used. `thread_id = 0` means no topic. A chat appears only after the bot has received a message from it.

## Security and permissions

- The bot token lives in a Worker secret, never in code.
- Source tokens are random, shown once at creation, and only the hash is stored. With 32 random characters, plain SHA-256 is enough; no salt is needed.
- Never log `X-Source-Token` or request bodies, otherwise hashing buys nothing.
- The webhook is registered with `secret_token`. The Worker rejects any request missing or failing the `X-Telegram-Bot-Api-Secret-Token` header, so nobody can forge an update to run commands.
- Permissions come from `from.id` and the `users` table. A group `chat_id` is never used for authorization.
- Leaked source token: rotate that source. Leaked bot token: change it through @BotFather and update the `TG_TOKEN` secret.
- Web login links are one-time and expire in 5 minutes; the session cookie is `HttpOnly` and `Secure`.
- The web destination picker reads `seen_chats` for the session user only, so it never reveals another user's groups.
- A plaintext token appears only in the create or rotate response, served with `Cache-Control: no-store`. It is not written to D1, logs, or any later page.

## Non-functional requirements

- Latency from source call to message on Telegram: under 3 seconds normally.
- Cost stays within the free tier of Workers and D1. D1 free allows about 100k rows written per day; each incoming message costs one status update row.
- D1 has one primary. A Worker far from the primary pays query latency; acceptable at this scale.
- No message history. Logs live only in Workers Logs.
- Adding a source or chat needs no redeploy, only a row.
- Plain text only; jobs own their formatting.

## Implementation phases

- [ ] Phase 1: create the bot, create D1 and the migration, deploy the Worker with webhook and secret, `users` table, `/invite`, `/start`.
- [ ] Phase 2: `/route here` issues hashed tokens, `/ingest` looks up D1 and sends, writes `last_*`.
- [ ] Phase 3: `/route set`, `/route del`, `/route rotate`, `/route list`, `/id`, `/status`.
- [ ] Phase 4: update server jobs with the `notify-run.sh` wrapper using each source's token.
- [ ] Phase 5: web UI with source creation, `/login`, admin page, `seen_chats` recording.

## Risks, limits and open questions

- Telegram caps a message at 4096 characters: content is truncated at 4000. V1 does not send files.
- HTML tags count toward the 4000-character cap. A message cut mid-tag is delivered as plain text by the fallback.
- If the Worker fails or Telegram is down, messages are lost because there is no queue. Sources must retry.
- Moving a group to a supergroup changes `chat_id`. The source destination must be updated.
- The web picker only shows chats the bot has already received a message from. A brand-new group needs `/route here` or a pasted chat id.
- A pasted chat id is checked with `getChat`, so a typo or a chat the bot is not in is rejected before the source is created.
- `/status` reflects delivery, not whether the job succeeded.
- Heavy traffic still costs one row write per message; status is best-effort and may miss rows.
