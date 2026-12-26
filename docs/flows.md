# Teletify usage flows

Eight main cases. Every flow goes through the Worker, state lives in D1.

## Case 1: A new user joins

```mermaid
sequenceDiagram
  autonumber
  participant A as Admin
  participant B as Bot + Worker
  participant D as D1
  participant U as New user

  A->>B: /invite 1 7
  B->>D: INSERT invites(code, uses_left=1, expires_at=now+7d, created_by)
  B-->>A: Code ABC123, 1 use, expires in 7 days
  A->>U: Send the code out of band
  U->>B: /start ABC123
  B->>D: SELECT users WHERE user_id
  B->>D: SELECT invites WHERE code
  alt Code bad, expired or exhausted
    B-->>U: Code not usable
  else Code valid
    B->>D: batch(UPDATE invites SET uses_left=uses_left-1 WHERE code AND uses_left>0, INSERT users)
    B-->>U: Activated. Create a source with /route here label
  end
```

Every rejection uses the same message so no code is revealed.

## Case 2: Creating a source in a group or topic

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant B as Bot + Worker
  participant D as D1
  participant G as Group + topic

  U->>B: /route here backup (sent in the group, topic 12)
  B->>D: SELECT users WHERE user_id, check active
  B->>D: SELECT sources WHERE user_id AND label
  alt User never pressed Start
    B-->>G: Press Start with the bot and retry
    Note over G: Command message is kept
  else Label exists and is not routed
    B->>D: UPDATE sources SET chat_id, thread_id WHERE id
    B-->>G: backup now sends here
  else Label exists and is routed elsewhere
    B-->>G: Label backup already exists
  else Label is free
    B->>D: INSERT sources(user_id, label, token_hash, chat_id, thread_id)
    B->>U: DM token src_... shown once
    B-->>G: Delete the command message when allowed
  end
```

- In a private chat the token is returned in place, no DM needed.
- `/route set <label> <chat_id>[:thread_id]` is the manual path, same steps after validation. On an existing source it moves the destination and keeps the token.
- A duplicate label is blocked by `UNIQUE (user_id, label)` only when the existing source is already routed.

## Case 3: A source sends a message (main path)

```mermaid
sequenceDiagram
  autonumber
  participant S as Server + cron
  participant W as Worker
  participant D as D1
  participant T as Telegram

  S->>W: POST /ingest, X-Source-Token
  W->>W: hash = sha256(token)
  W->>D: SELECT sources JOIN users WHERE token_hash AND active=1
  alt No row
    W-->>S: 401 invalid token
  else Row found, chat_id is null
    W-->>S: 409 not_routed
  else Row found, routed
    W->>T: sendMessage(chat_id, thread_id, "[Name/label] body")
    alt Telegram accepted
      W->>D: UPDATE sources SET last_at, last_ok=1, last_code=200
      W-->>S: 200
    else Telegram failed
      W->>D: UPDATE sources SET last_at, last_ok=0, last_code, last_error
      W-->>S: 502
    end
  end
```

- Delivery is to the Telegram chat, not to a specific user. Anyone in the group can read it.
- A source created with "set later in Telegram" has no `chat_id`; it returns 409 until `/route here` or `/route set` binds it.
- Updating `last_*` is best-effort: a write failure does not change the response code.

## Case 4: Rotating a token

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant B as Bot + Worker
  participant D as D1

  U->>B: /route rotate backup
  B->>D: SELECT sources WHERE user_id AND label
  B->>B: Generate a new token, compute a new hash
  B->>D: UPDATE sources SET token_hash=new WHERE id
  B-->>U: DM the new token
  Note over D: The old token returns 401 immediately, last_* is kept
  Note over B: If the DM fails, the old token is restored
```

## Case 5: Checking delivery status

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant B as Bot + Worker
  participant D as D1

  U->>B: /status
  B->>D: SELECT label, last_at, last_ok, last_code FROM sources WHERE user_id
  B-->>U: backup | 2 minutes ago | ok, cv | 3 hours ago | error 403: Forbidden
```

If the age grows with no new write, the job never called the Worker. There is no other signal.

A source with no destination is listed as `alerts | not routed`, not as "never sent".

## Case 6: Signing into the web UI

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant B as Bot + Worker
  participant D as D1

  U->>B: /login (private chat)
  B->>D: INSERT login_tokens(id, user_id, expires_at=now+5m)
  B-->>U: One-time link
  U->>B: GET /login?t=id
  B->>D: DELETE FROM login_tokens WHERE id AND expires_at>now RETURNING user_id
  alt Row returned
    B->>D: INSERT sessions(id, user_id, expires_at=now+7d)
    B-->>U: Set-Cookie HttpOnly Secure, 7 days
  else No row
    B-->>U: Link expired
  end
  U->>B: GET / with the cookie
  B->>D: SELECT sources WHERE user_id
  B-->>U: Source list with create, rotate and delete
```

The admin also gets `/admin` to create invite codes and lock users.

## Case 7: Commands in a private chat with the bot

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant B as Bot + Worker
  participant D as D1

  U->>B: /route here backup (private chat with the bot)
  B->>D: SELECT users WHERE user_id, check active
  alt Not activated
    B-->>U: Use /start code first
  else Activated
    B->>D: INSERT sources(user_id, label, token_hash, chat_id, thread_id=null)
    B-->>U: Token src_... shown once
  end
  Note over B: chat_id equals user_id, so messages get [backup], not [Name/backup]
  U->>B: /route set cv 987654321
  B->>D: INSERT sources(user_id, label, token_hash, chat_id=987654321)
  B-->>U: Token src_... shown once
  U->>B: /route list or /status
  B->>D: SELECT label, last_* FROM sources WHERE user_id
  B-->>U: Result
  U->>B: Text that is not a command
  B-->>U: Command list
```

- `/route here` in a private chat is the main path, no need to know your own id.
- `/route set <label> <chat_id>` is for another chat or a group.
- The token is returned in the private chat; nothing is deleted.
- Label rule: when `chat_id` is positive and equals the source's `user_id`, use `[label]`; otherwise `[first_name/label]`.
- The bot does not chat freely and does not forward text. Unknown text gets the command list.

## Case 8: Creating a source on the web

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant W as Worker + web
  participant D as D1
  participant T as Telegram

  U->>W: POST /sources/new (label, destination)
  W->>D: SELECT seen_chats WHERE user_id
  alt Destination from seen chats
    W->>D: INSERT sources(chat_id, thread_id)
  else Pasted chat id
    W->>T: getChat(chat_id)
    alt Bot is a member
      W->>D: INSERT sources(chat_id, thread_id)
      W->>D: UPSERT seen_chats
    else Bad id, or bot or user not a member
      W-->>U: 400, the bot is not in that chat
    end
  else Set later in Telegram
    W->>D: INSERT sources(chat_id = null)
  end
  W-->>U: Token page, Cache-Control no-store
  Note over U,D: Only the hash is stored, the token is never shown again
```

- The POST response is the token page itself, no redirect, so the plaintext token never exists anywhere else.
- `seen_chats` is written from every message update sent by an active user and keyed by `from.id`, so the picker never lists another user's groups.
- A group appears in the picker only after the bot receives a message from it. Otherwise paste the chat id.
- Rotating from the dashboard returns the same token page.

## Edge cases

| Situation | Behavior |
| --- | --- |
| Wrong or missing token | 401, same body |
| Source not routed | 409 `not_routed`; bind it with `/route here` or `/route set` |
| Chat not in the web picker | Paste the chat id; `getChat` rejects an id the bot is not in |
| Token page reloaded | The browser asks to resubmit the form; no token is stored to re-show |
| Locked user | Commands rejected; sources stop too because the query joins `users.active = 1` |
| Telegram 429 | 502 with `last_code=429`, the source retries |
| Job never runs | No new row, the age in `/status` grows |
| Group becomes a supergroup | `chat_id` changes, fix the destination with `/route set` |
| Rotate while sending | The in-flight message uses the old hash and may get one 401 |
| Source deleted | Row is deleted, the token dies immediately |
