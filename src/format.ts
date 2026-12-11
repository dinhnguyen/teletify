export function truncateText(text: string, max = 4000): string {
  let out = '';
  for (const ch of text) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function formatNotification(
  firstName: string,
  source: { label: string; chatId: string | null; userId: number },
  body: string,
  html = false,
): string {
  const scope = source.chatId === String(source.userId) ? source.label : `${firstName}/${source.label}`;
  return truncateText(`[${html ? escapeHtml(scope) : scope}] ${body}`);
}

export function formatAge(ms: number): string {
  if (ms < 60_000) return 'just now';
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} minutes ago`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)} hours ago`;
  return `${Math.floor(ms / 86_400_000)} days ago`;
}
