import { escapeHtml, page } from './page';
import { getMe } from './telegram';
import type { Env } from './types';

export async function handleGuide(env: Env, url: URL): Promise<Response> {
  const rawBot = url.searchParams.get('bot');
  const rawCode = url.searchParams.get('code');
  const username = rawBot && /^[A-Za-z0-9_]{2,29}bot$/i.test(rawBot) ? await getMe(env) : null;
  const bot = username && username.toLowerCase() === rawBot?.toLowerCase() ? username : null;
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
