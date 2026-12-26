export interface Env {
  DB: D1Database;
  TG_TOKEN: string;
  WEBHOOK_SECRET: string;
  ADMIN_ID: string;
}

export type Role = 'admin' | 'user';

export interface User {
  userId: number;
  role: Role;
  active: number;
  firstName: string;
  joinedAt: number;
}

export interface Source {
  id: number;
  userId: number;
  label: string;
  tokenHash: string;
  chatId: string | null;
  threadId: number | null;
  createdAt: number;
  lastAt: number | null;
  lastOk: number | null;
  lastCode: number | null;
  lastError: string | null;
}

export interface SeenChat {
  chatId: string;
  threadId: number;
  title: string | null;
  type: string;
}

export interface ChatInfo {
  title?: string;
  type?: string;
  permissions?: { can_send_messages?: boolean };
}

export interface ChatMember {
  status?: string;
  is_member?: boolean;
  can_send_messages?: boolean;
  can_post_messages?: boolean;
}

export interface Outgoing {
  chatId: string;
  threadId: number | null;
  text: string;
  copy?: string;
}

export interface TelegramCallback {
  id: string;
  chatId: string;
  messageId: number;
  data: string;
}

export interface TelegramMessage {
  messageId: number;
  chatId: string;
  chatType: string;
  chatTitle: string | null;
  threadId: number | null;
  fromId: number;
  fromFirstName: string;
  text: string;
}

export interface CommandResult {
  replies: Outgoing[];
  deleteCommand: boolean;
  undo?: () => Promise<unknown>;
}
