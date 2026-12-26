# Teletify

Send text from any job, script, or service to a Telegram chat. One Worker, one D1 database, one token per source.

A source posts to `POST /ingest` with its token. The Worker checks the token hash, adds a `[label]` prefix, and sends the message to the source's Telegram destination. About ten people share one bot; each person sees only their own sources and destinations.

- Caller guide: [docs/integration.md](docs/integration.md)
- AI integration guide: [docs/ai-integration.md](docs/ai-integration.md)
- Product spec: [docs/prd.md](docs/prd.md)
- Usage flows: [docs/flows.md](docs/flows.md)

## Requirements

- A Cloudflare account with Workers and D1.
- Node.js 22.19 or newer.
- A Telegram bot created with [@BotFather](https://t.me/BotFather).

## Deploy

1. Install dependencies.

   ```sh
   npm install
   npx wrangler login
   ```

2. Create the D1 database and put its id in `wrangler.jsonc`, replacing the all-zero `database_id`.

   ```sh
   npx wrangler d1 create teletify
   ```

3. Store the bot token, webhook secret, and your Telegram user id as Worker secrets. The admin is created on the first message from that id.

   ```sh
   npx wrangler secret put TG_TOKEN
   npx wrangler secret put WEBHOOK_SECRET   # openssl rand -hex 32
   npx wrangler secret put ADMIN_ID
   ```

   Send `/id` to the bot from a private chat to read your id. The first admin must exist before anyone sends `/id`, so use the id from @userinfobot or the Bot API if needed. Keep the webhook secret for step 5.

4. Apply migrations and deploy.

   ```sh
   npm run migrate:remote
   npm run deploy
   ```

5. Point Telegram at the Worker. Put the bot token and secret in environment variables first, so they are not written to shell history.

   ```sh
   export TG_TOKEN='123456:ABC...'
   export WEBHOOK_SECRET='the same secret as step 3'
   export WORKER_URL='https://teletify.<your-subdomain>.workers.dev'
   curl -sS -X POST "https://api.telegram.org/bot${TG_TOKEN}/setWebhook" \
     --data-urlencode "url=${WORKER_URL}/webhook" \
     --data-urlencode "secret_token=${WEBHOOK_SECRET}" \
     --data-urlencode 'allowed_updates=["message","callback_query"]'
   ```

   The response is `{"ok":true,...}`. `callback_query` is required for the buttons on token messages. Re-run this step after deploying a version that adds new update types. Do not call `/webhook` from anything except Telegram.

6. Learn the id of any group the bot should reach. Add the bot to the group, send a message there, then send `/id` in the group. The web destination picker also lists chats the bot has seen.

## Local development

Create `.dev.vars` with local values, apply migrations to the local D1, then start Wrangler:

```sh
cat > .dev.vars <<'EOF'
TG_TOKEN=123456:ABC...
WEBHOOK_SECRET=local-secret
ADMIN_ID=123456789
EOF
npm run migrate:local
npm run dev
```

`.dev.vars` is git-ignored. The tests use their own bindings and do not read it.

## Use

1. Send `/login` to the bot in a private chat. Open the one-time link; it expires in five minutes and the session lasts seven days.
2. Create a source at `/sources/new`. Pick a destination the bot has seen, paste a chat id for a group the bot is in, or choose "Set later in Telegram".
3. Copy the token from the response. It is shown only once. If it is lost, rotate the source and update the caller. The message has Copy and Delete buttons; Delete removes it from the chat. The dashboard can send a test message and edit a source destination without changing the token.
4. Send a message to the source:

   ```sh
   TELETIFY_URL='https://teletify.<your-subdomain>.workers.dev' \
   TELETIFY_TOKEN='src_...' \
   ./scripts/notify-run.sh <<'EOF'
   Backup finished in 42s.
   EOF
   ```

   The script reads stdin, posts it to `/ingest`, and prints the response body and HTTP status. Set `TELETIFY_PARSE_MODE=HTML` to send Telegram HTML instead of plain text. Put both variables in the job's environment, not in the script.

See [docs/integration.md](docs/integration.md) for response codes, HTML formatting, webhook relays, and retry rules.

For AI clients, `npm run mcp` starts a local stdio MCP server with a `send_notification` tool. Setup and config are in [docs/integration.md#ai-clients-mcp](docs/integration.md#ai-clients-mcp).

## Commands

| Command | What it does |
| --- | --- |
| `/start <code>` | Redeem an invite in a private chat |
| `/login` | One-time web login link, valid five minutes |
| `/route here <label>` | Create or bind a source to the current chat |
| `/route set <label> <chat_id>[:thread_id]` | Create or move a source to a known chat |
| `/route list` | List your sources |
| `/route rotate <label>` | New token for a source |
| `/route del <label>` | Delete a source |
| `/status` | Last delivery per source |
| `/id` | Show the current chat id |

Admins get `/invite [uses] [days]`, which mints a code for `/start`; the code is sent to the admin's DM when `/invite` is used in a group.

## Security notes

- The Worker stores only the SHA-256 hash of a source token and never writes the token or a request body to logs.
- Source tokens are shown once, in a `Cache-Control: no-store` response.
- Every web page is server-rendered; the session cookie is `HttpOnly`, `Secure`, `SameSite=Lax`, and lasts seven days.
- A locked user's sources return `401` on the next request, without a deploy.
- Run the tests with `npm test`.
