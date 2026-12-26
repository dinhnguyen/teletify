import { deleteExpiredAuth, deleteOrphanSeenChats } from './db';
import { handleIngest } from './ingest';
import type { Env } from './types';
import { handleWeb } from './web';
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
    return handleWeb(env, request, url, now);
  },

  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    await deleteExpiredAuth(env.DB, Date.now());
    await deleteOrphanSeenChats(env.DB);
  },
} satisfies ExportedHandler<Env>;
