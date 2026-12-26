# Teletify integration guide for AI assistants

> Give this file to an AI coding assistant when it needs to add Teletify notifications to a project. It contains the short, executable contract. The full human reference is [integration.md](integration.md).

## What Teletify does

Teletify accepts one plain-text message over HTTP and delivers it to a Telegram chat. There is no SDK, no JSON schema, and no queue. Integration means one `POST` request.

## Values the assistant needs

Do not invent these. If any are missing, ask the user.

| Name | Example | Notes |
| --- | --- | --- |
| `TELETIFY_URL` | `https://teletify.dinhnn.com` | Base URL, no trailing slash |
| `TELETIFY_TOKEN` | `src_your_token` | Secret. One per source. Shown once when the source is created |
| `TELETIFY_PARSE_MODE` | `plain` or `html` | Optional. Default is `plain` |

If the user has no token, they can create a source at `{TELETIFY_URL}/sources/new` or send `/route here <label>` to the bot. The source must be routed to a chat, or `/ingest` returns `409`.

## Request contract

```http
POST {TELETIFY_URL}/ingest
X-Source-Token: {TELETIFY_TOKEN}
Content-Type: text/plain; charset=utf-8
X-Parse-Mode: HTML

<raw UTF-8 message>
```

Rules:

- The body is raw text, not JSON. Do not wrap it in `{"text": "..."}`.
- Do not add the `[label]` prefix. The Worker adds it.
- With curl, use `--data-binary`, not `-d`, so newlines and leading dashes survive.
- Send `Content-Type: text/plain; charset=utf-8`.
- Omit `X-Parse-Mode` for plain text. Send `HTML` only when the body contains Telegram HTML.
- The Worker truncates the final message at 4000 characters, including the prefix.
- Empty or whitespace-only bodies return `400 {"error":"empty"}`.
- Bodies are limited to 64 KB. Larger requests return `413 {"error":"too_large"}`.
- Only `POST` is accepted. Other methods return `405 {"error":"method"}`.

## HTML mode

Send `X-Parse-Mode: HTML` to render a subset of Telegram HTML:

```http
POST {TELETIFY_URL}/ingest
X-Source-Token: {TELETIFY_TOKEN}
Content-Type: text/plain; charset=utf-8
X-Parse-Mode: HTML

<b>Backup failed</b>
<pre>exit 1
tar: write error</pre>
```

Supported tags: `<b>`, `<strong>`, `<i>`, `<em>`, `<u>`, `<s>`, `<del>`, `<a href="...">`, `<code>`, `<pre>`, `<blockquote>`, `<tg-spoiler>`.

- Escape `&`, `<`, and `>` in any text that is not markup.
- Telegram has no `<h1>`, `<ul>`, `<ol>`, or `<table>`. Write lists with `-` or `1.` yourself.
- Only `HTML` is accepted. Any other value returns `400 {"error":"parse_mode"}`.
- If Telegram rejects the markup, the Worker retries once without `parse_mode`. The message is still delivered, with the tags visible as text.

## Responses

| Status | Body | Meaning | Action |
| --- | --- | --- | --- |
| 200 | `{"ok":true}` | Delivered to Telegram | Done |
| 400 | `{"error":"empty"}` | Empty body | Fix the call |
| 400 | `{"error":"parse_mode"}` | Unsupported `X-Parse-Mode` value | Use `HTML` or omit the header |
| 401 | `{"error":"unauthorized"}` | Missing, unknown, revoked, or locked token | Fix or rotate the token |
| 405 | `{"error":"method"}` | Method is not `POST` | Use `POST` |
| 409 | `{"error":"not_routed"}` | The source has no destination | Route it in Telegram, then retry |
| 413 | `{"error":"too_large"}` | Body is over 64 KB | Send less text |
| 502 | `{"error":"telegram","code":N}` | Telegram rejected the message | Retry only when `code` is 0, 429 or 5xx |

`code` in a `502` is Telegram's status, not Teletify's. There is no queue: a `502` means the message was not delivered.

## Retry rules

- Do not retry `400`, `401`, `405`, `409`, or `413`. Fix the request or the source first.
- Retry network errors and HTTP `5xx` only, with a bounded backoff.
- A `502` whose `code` is a `4xx` other than `429` is a permanent Telegram rejection. Do not retry it.
- A retry can duplicate a message if the first call reached Telegram but the response was lost. Add a short dedupe window if duplicates matter.
- Telegram rate limits apply: about one message per second per chat, and about 30 per second across the bot. A `502` with `code: 429` means the caller is over the limit.

## Security rules

- Keep `TELETIFY_TOKEN` in an environment variable or secret manager. Never hardcode it in source, a URL, a query string, or a config file committed to git.
- Never log the token, request headers, or message bodies. Log only the status and a non-secret source label.
- Do not put secrets in the message body. Telegram chats are not a secret store.
- Use one token per source. Rotate a leaked token with `/route rotate <label>`; the old token stops working immediately.
- Delivery goes to a chat, not a person. Everyone in the group can read it.

## Implementation recipes

### Node 18+

```js
async function notify(text) {
  const response = await fetch(`${process.env.TELETIFY_URL}/ingest`, {
    method: 'POST',
    headers: {
      'X-Source-Token': process.env.TELETIFY_TOKEN,
      'Content-Type': 'text/plain; charset=utf-8',
    },
    body: text,
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Teletify ${response.status}: ${body}`);
  }
}
```

For HTML, add `'X-Parse-Mode': 'HTML'` to the headers.

### Python

```python
import os
import requests


def notify(text: str) -> None:
    response = requests.post(
        f"{os.environ['TELETIFY_URL']}/ingest",
        headers={"X-Source-Token": os.environ["TELETIFY_TOKEN"]},
        data=text.encode("utf-8"),
        timeout=10,
    )
    response.raise_for_status()
```

### Shell

```sh
notify() {
  curl -fsS -X POST "${TELETIFY_URL}/ingest" \
    -H "X-Source-Token: ${TELETIFY_TOKEN}" \
    -H "Content-Type: text/plain; charset=utf-8" \
    --data-binary "$1"
}
```

### GitHub Actions

```yaml
- name: Notify Teletify
  env:
    TELETIFY_URL: ${{ vars.TELETIFY_URL }}
    TELETIFY_TOKEN: ${{ secrets.TELETIFY_TOKEN }}
  run: |
    curl -fsS -X POST "$TELETIFY_URL/ingest" \
      -H "X-Source-Token: $TELETIFY_TOKEN" \
      -H "Content-Type: text/plain; charset=utf-8" \
      --data-binary "Deploy finished: ${{ github.sha }}"
```

## Verification

After implementing:

1. Send a short test message.
2. Expect HTTP `200` with `{"ok":true}`.
3. Confirm the message arrived in the destination chat.
4. Confirm the token does not appear in logs, source, or the test output.

## Copy-paste prompt for an AI assistant

```text
Add Teletify notifications to this project.

Use environment variables TELETIFY_URL and TELETIFY_TOKEN. TELETIFY_PARSE_MODE is
optional and may be "plain" or "html".

Contract:
- POST {TELETIFY_URL}/ingest
- Header: X-Source-Token: {TELETIFY_TOKEN}
- Header: Content-Type: text/plain; charset=utf-8
- Body: raw UTF-8 text, not JSON
- Optional header: X-Parse-Mode: HTML

Do not hardcode the token. Do not put it in a URL or log it. Do not add a [label]
prefix; the server does that. The server truncates at 4000 characters.

Treat 200 {"ok":true} as success. Do not retry 400, 401, 405, 409, or 413. Retry network
errors and 5xx with bounded backoff. For 502, the "code" field is Telegram's
status; do not retry a 502 whose code is 4xx other than 429.

Use one token per source. Keep the notification failure from crashing the main
job unless the user asks for that behavior.

After implementing, send a test message and confirm it arrived.
```

## Checklist

- [ ] URL and token come from environment variables or a secret manager.
- [ ] Request uses `POST` and a raw UTF-8 body.
- [ ] `X-Source-Token` is set, and the token is never in the URL.
- [ ] `Content-Type: text/plain; charset=utf-8` is set.
- [ ] No `[label]` prefix is added by the caller.
- [ ] HTML is escaped and only sent with `X-Parse-Mode: HTML`.
- [ ] `4xx` errors are not retried; network errors and `5xx` use bounded backoff.
- [ ] Notification failure does not crash the main job unless the user wants it to.
- [ ] A test message was delivered and the token was not logged.
