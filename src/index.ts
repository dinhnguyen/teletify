import { handleIngest } from './ingest';
import type { Env } from './types';
import { handleWebhook } from './webhook';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const now = Date.now();

    if (url.pathname === '/health') {
      return Response.json({ ok: true });
    }
    if (url.pathname === '/ingest') {
      return handleIngest(env, request, now);
    }
    if (url.pathname === '/webhook') {
      return handleWebhook(env, request, now, url.origin);
    }
    return new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
