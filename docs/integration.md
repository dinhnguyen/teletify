# Integrating a source with Teletify

A source is any job, script, or service that sends messages to Teletify. Every source uses one endpoint and one token.

## Before you start

You need:

- The Worker base URL, for example `https://teletify.example.workers.dev`.
- A source label and token. Create the source on the web (`/sources/new`) or in Telegram with `/route here <label>`. The token is shown once. Store it in the source's secret store.
- A destination. A source created with "Set later in Telegram" returns `409` until it is bound with `/route here <label>`.

The token is a secret. Keep it out of code, URLs, shell history, and logs.

## Send a message

```http
POST /ingest HTTP/1.1
Host: teletify.example.workers.dev
X-Source-Token: src_4Qm7xT2vR9kLpA3nB6yWc8ZdE1hFs5Ju
Content-Type: text/plain; charset=utf-8

Backup finished in 42s, 3 files uploaded.
```

- The body is the message, raw UTF-8. There is no JSON wrapper.
- The Worker adds the prefix itself: `[label]` for the owner's private chat, `[Name/label]` everywhere else. Do not add it again.
- Messages are truncated at 4000 characters. Telegram rejects anything over 4096.
- Plain text is the default. Send `X-Parse-Mode: HTML` to enable bold, code blocks, and links. See [Formatting with HTML](#formatting-with-html).
- An empty or whitespace-only body returns `400`.
- The body is limited to 64 KB. A larger request returns `413 {"error":"too_large"}`.
- Only `POST` is accepted. Other methods return `405 {"error":"method"}`.

## Formatting with HTML

Send the header `X-Parse-Mode: HTML` to have Telegram render a subset of HTML. Without the header the body is sent as plain text and every character is visible.

```http
POST /ingest HTTP/1.1
Host: teletify.example.workers.dev
X-Source-Token: src_4Qm7xT2vR9kLpA3nB6yWc8ZdE1hFs5Ju
X-Parse-Mode: HTML
Content-Type: text/plain; charset=utf-8

<b>Backup failed</b>
<pre>exit 1
tar: write error</pre>
```

Supported tags: `<b>`, `<strong>`, `<i>`, `<em>`, `<u>`, `<s>`, `<del>`, `<a href="...">`, `<code>`, `<pre>`, `<blockquote>`, `<tg-spoiler>`.

- Escape `&`, `<`, `>` as `&amp;`, `&lt;`, `&gt;` in any text you did not write as markup.
- Telegram has no `<h1>`, `<ul>`, `<ol>`, or `<table>`. Write lists with `-` or `1.` yourself.
- Tags and entities count toward the 4000-character cap.
- If Telegram rejects the markup (`can't parse entities`), the Worker retries once without `parse_mode`. The message is still delivered, with the tags visible as text.
- Only `HTML` is accepted in the header. Any other value returns `400 {"error":"parse_mode"}`.

## Responses

| Status | Body | Meaning | Retry |
| --- | --- | --- | --- |
| 200 | `{"ok":true}` | Delivered to Telegram | No |
| 400 | `{"error":"empty"}` | Empty body | No, fix the call |
| 400 | `{"error":"parse_mode"}` | Unsupported `X-Parse-Mode` value | No, use `HTML` or omit it |
| 401 | `{"error":"unauthorized"}` | Missing, unknown, revoked token, or locked user | No, fix the token |
| 405 | `{"error":"method"}` | Method is not `POST` | No, use `POST` |
| 409 | `{"error":"not_routed"}` | The source has no destination | No, route it in Telegram |
| 413 | `{"error":"too_large"}` | Body is over 64 KB | No, send less text |
| 502 | `{"error":"telegram","code":N}` | Telegram rejected the message | Only when `code` is 0, 429 or 5xx, with backoff |

- There is no queue. A `502` means the message was not delivered. Retry on network errors and 5xx only. A `502` whose `code` is any other 4xx is permanent, so fix the source or the message instead. `code: 0` means the Worker could not reach Telegram.
- A retry can duplicate a message if the first call reached Telegram but the response was lost. Use a short dedupe window in the caller if duplicates matter.
- `last_*` status is best effort. A failed status write does not change the response.

## Examples

### curl

```sh
curl -fsS -X POST "$TELETIFY_URL/ingest" \
  -H "X-Source-Token: $TELETIFY_TOKEN" \
  -H "Content-Type: text/plain; charset=utf-8" \
  --data-binary "Deploy finished: $GIT_SHA"
```

`-f` makes curl exit non-zero on 4xx and 5xx. Drop it if the caller must read the response body on errors. Add `-H "X-Parse-Mode: HTML"` when the body contains markup.

### Shell function

```sh
notify() {
  curl -sS -X POST "${TELETIFY_URL}/ingest" \
    -H "X-Source-Token: ${TELETIFY_TOKEN}" \
    --data-binary "$1"
}
```

Export `TELETIFY_URL` and `TELETIFY_TOKEN` in the job environment, for example from a systemd `EnvironmentFile` with mode `0600`.

### Node 18+

```js
await fetch(`${process.env.TELETIFY_URL}/ingest`, {
  method: 'POST',
  headers: {
    'X-Source-Token': process.env.TELETIFY_TOKEN,
    'Content-Type': 'text/plain; charset=utf-8',
  },
  body: text,
});
```

### Python

```python
import os
import requests

requests.post(
    f"{os.environ['TELETIFY_URL']}/ingest",
    headers={"X-Source-Token": os.environ["TELETIFY_TOKEN"]},
    data=text.encode("utf-8"),
    timeout=10,
)
```

### GitHub Actions

```yaml
- name: Notify Teletify
  env:
    TELETIFY_TOKEN: ${{ secrets.TELETIFY_TOKEN }}
    TELETIFY_URL: ${{ vars.TELETIFY_URL }}
  run: |
    curl -fsS -X POST "$TELETIFY_URL/ingest" \
      -H "X-Source-Token: $TELETIFY_TOKEN" \
      --data-binary "Deploy finished: ${{ github.sha }}"
```

### Cron jobs

Wrap the job so its output and exit code are reported:

```sh
#!/usr/bin/env bash
set -uo pipefail

if out=$("$@" 2>&1); then code=0; else code=$?; fi
printf 'job %s exited %s\n%s\n' "$*" "$code" "$out" | "${TELETIFY_HOME}/scripts/notify-run.sh"

exit "$code"
```

`notify-run.sh` reads stdin and prints the HTTP status code. Set `TELETIFY_PARSE_MODE=HTML` when the job emits markup. Truncate noisy output before sending, or let the Worker truncate at 4000 characters.

## AI clients (MCP)

The repository includes a local stdio MCP server with one tool, `send_notification`. It wraps the same `/ingest` call, so responses and limits are identical. The base URL and token come from the server's environment, never from tool arguments.

Install dependencies once, then point the client at the server:

```json
{
  "mcpServers": {
    "teletify": {
      "command": "/absolute/path/to/teletify/node_modules/.bin/tsx",
      "args": ["/absolute/path/to/teletify/mcp/server.ts"],
      "env": {
        "TELETIFY_URL": "https://teletify.dinhnn.com",
        "TELETIFY_TOKEN": "${TELETIFY_TOKEN}"
      }
    }
  }
}
```

Claude Code expands `${TELETIFY_TOKEN}` from the environment. A client without expansion needs the token in the config file directly; keep that file out of version control.

The tool takes `text` and an optional `parse_mode` of `plain` or `html`. It returns `Delivered.` on success, or the status and error from `/ingest` (for example `409 not_routed`) without throwing. The server writes JSON-RPC on stdout and logs only on stderr, so do not add `console.log` to it.

## Webhook senders

Teletify accepts plain text on `/ingest`, not third-party webhook payloads. A service that posts JSON, signs its requests, or uses its own event schema needs a small relay:

```
provider webhook -> your relay -> POST /ingest (text) -> Telegram
```

The relay can be a Cloudflare Worker, a serverless function, or a CI job. It must:

- Verify the provider's signature before reading the event.
- Extract the fields you care about and format a short plain-text message.
- Keep the Teletify token in a server-side secret, never in the provider's webhook configuration.
- Return `2xx` to the provider only after Teletify accepted the message, or acknowledge first and retry from a queue.

If the provider supports a raw text body and custom headers, it can call `/ingest` directly. Most do not, so the relay is the normal path.

Teletify itself has one webhook: Telegram calls `POST /webhook` with the `X-Telegram-Bot-Api-Secret-Token` header. It is not a public integration surface and third parties must not call it.

## Limits and behavior

- Telegram rate limits apply: about one message per second per chat, and about 30 per second across the bot. A `502` with `code: 429` means you are over the limit.
- Delivery is to the chat, not to a person. Everyone in the group can read it.
- Moving a group to a supergroup changes its `chat_id`. The source destination must be updated with `/route set`.
- There is no message history and no public read API.
- `/status` in Telegram and the web dashboard show the last delivery per source. They do not show whether the job itself succeeded.

## Security checklist

- Put the token in an environment variable or secret manager, never in code or a repository.
- Use HTTPS. Never put the token in a query string.
- Use one token per source. Rotate it if it leaks; the old token stops working immediately.
- Keep secrets out of message bodies. Telegram chats are not a secret store.
- A locked user's sources stop working on the next call, without a deploy.

## Quick reference

| Item | Value |
| --- | --- |
| Endpoint | `POST {base}/ingest` |
| Auth header | `X-Source-Token: src_...` |
| Body | Raw UTF-8 text |
| Formatting | Omit `X-Parse-Mode` for plain text, send `HTML` for markup |
| Max length | 4000 characters, truncated |
| Max body | 64 KB |
| Method | `POST` only |
| Success | `200 {"ok":true}` |
| Telegram failure | `502 {"error":"telegram","code":N}` |
| No destination | `409 {"error":"not_routed"}` |
| Bad token | `401 {"error":"unauthorized"}` |
