import type { User } from './types';

export const SECURITY_HEADERS = {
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

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function page(title: string, user: User | null, body: string, status = 200): Response {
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
