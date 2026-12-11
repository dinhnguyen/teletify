export interface NotifyConfig {
  baseUrl: string;
  token: string;
}

export interface NotifyInput {
  text: string;
  parseMode?: 'plain' | 'html';
}

export interface NotifyResult {
  ok: boolean;
  status: number;
  error?: string;
  code?: number;
}

export async function sendNotification(
  config: NotifyConfig,
  input: NotifyInput,
): Promise<NotifyResult> {
  const headers: Record<string, string> = {
    'X-Source-Token': config.token,
    'Content-Type': 'text/plain; charset=utf-8',
  };
  if (input.parseMode === 'html') headers['X-Parse-Mode'] = 'HTML';

  let response: Response;
  try {
    response = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/ingest`, {
      method: 'POST',
      headers,
      body: input.text,
    });
  } catch {
    return { ok: false, status: 0, error: 'network' };
  }

  if (response.ok) return { ok: true, status: response.status };

  const body = await response.json().catch(() => null) as { error?: unknown; code?: unknown } | null;
  const result: NotifyResult = {
    ok: false,
    status: response.status,
    error: typeof body?.error === 'string' ? body.error : 'http_error',
  };
  if (typeof body?.code === 'number') result.code = body.code;
  return result;
}
