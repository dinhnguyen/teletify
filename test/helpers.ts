import { env } from 'cloudflare:test';

export async function resetDb(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions'),
    env.DB.prepare('DELETE FROM login_tokens'),
    env.DB.prepare('DELETE FROM sources'),
    env.DB.prepare('DELETE FROM seen_chats'),
    env.DB.prepare('DELETE FROM invites'),
    env.DB.prepare('DELETE FROM users'),
  ]);
}
