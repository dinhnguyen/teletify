import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { sendNotification } from './notify';

declare const process: {
  env: Record<string, string | undefined>;
  exit(code: number): never;
};

const baseUrl = process.env.TELETIFY_URL;
const token = process.env.TELETIFY_TOKEN;

if (!baseUrl || !token) {
  console.error('TELETIFY_URL and TELETIFY_TOKEN must be set.');
  process.exit(1);
}

const server = new McpServer({ name: 'teletify', version: '1.0.0' });

server.registerTool('send_notification', {
  title: 'Send Telegram notification',
  description: 'Send a message through Teletify to the chat routed to this source.',
  inputSchema: {
    text: z.string().min(1).describe('Message body. Plain text unless parse_mode is html.'),
    parse_mode: z.enum(['plain', 'html']).optional()
      .describe('Use html for Telegram HTML tags. Defaults to plain.'),
  },
  annotations: { readOnlyHint: false, openWorldHint: true },
}, async ({ text, parse_mode }) => {
  const result = await sendNotification({ baseUrl, token }, { text, parseMode: parse_mode });

  if (result.ok) {
    return { content: [{ type: 'text' as const, text: 'Delivered.' }] };
  }

  const details = result.code
    ? `${result.status} ${result.error} (Telegram ${result.code})`
    : `${result.status} ${result.error}`;
  return {
    content: [{ type: 'text' as const, text: `Not delivered: ${details}` }],
    isError: true,
  };
});

await server.connect(new StdioServerTransport());
