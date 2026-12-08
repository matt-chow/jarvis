// Partner chat and comments on shared items (D-057).

export interface Message {
  id: string;
  thread: string;
  author_id: string;
  client_id: string;
  body: string;
  created_at: number;
}

export interface MessagePage {
  messages: Message[];
  partner_read_at: number | null;
}

export interface UnreadThread {
  thread: string;
  count: number;
  last_at: number;
}

export interface Unread {
  total: number;
  threads: UnreadThread[];
}

export interface NewMessage {
  thread: string;
  body: string;
  client_id: string;
}

export const CHAT = "chat";
export const BODY_MAX = 2000;
/** Fired after this device marks a thread read, so unread badges refresh. */
export const UNREAD_EVENT = "directory:unread";

/** The outbox document key for queued sends in a thread. */
export const messageDoc = (thread: string) => `msg:${thread}`;

export const threadOf = (kind: string, id: string) => `${kind}:${id}`;

/** `chat`, or `<kind>:<32-hex id>` for comments; anything else is not a thread. */
export function isThread(t: string | undefined): t is string {
  return t === CHAT || /^[a-z_]+:[0-9a-f]{32}$/.test(t ?? "");
}

/** Merge newly fetched messages into a list: one per id, oldest first. */
export function mergeMessages(current: Message[], incoming: Message[]): Message[] {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id));
}

/** Queued sends that the server hasn't confirmed yet (by client id). */
export function stillPending(pending: NewMessage[], sent: Message[]): NewMessage[] {
  const done = new Set(sent.map((m) => m.client_id));
  return pending.filter((p) => !done.has(p.client_id));
}

export function unreadFor(u: Unread | undefined, thread: string): number {
  return u?.threads.find((t) => t.thread === thread)?.count ?? 0;
}

export function messageError(code: string): string {
  switch (code) {
    case "no_partner":
      return "Invite your partner in Settings to start a conversation.";
    case "not_found":
      return "This item isn't shared any more, so its comments are closed.";
    case "invalid_input":
      return "Messages need 1 to 2,000 characters.";
    default:
      return "Couldn't send. Try again.";
  }
}
