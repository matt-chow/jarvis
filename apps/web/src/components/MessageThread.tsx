import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { OUTBOX_EVENT, SYNCED_EVENT } from "../hooks/useSync";
import { reportIfUnauthorized } from "../hooks/useSession";
import { api, ApiError, isNetworkError } from "../lib/api";
import { localDb } from "../lib/db";
import { BODY_MAX, CHAT, UNREAD_EVENT, mergeMessages, messageDoc, messageError, stillPending, type Message, type NewMessage } from "../lib/messages";
import type { Op } from "../lib/sync";
import { clientId } from "../lib/sync";
import { Button, inputClass, Panel } from "./ui";

// A conversation with the partner (D-057): the chat, or the comments on one
// shared item. Polls while open; sends offline go through the outbox and
// the server stores each client id once.

const time = (ms: number) =>
  new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

async function queued(thread: string): Promise<NewMessage[]> {
  const db = await localDb();
  return (await db.pendingFor(messageDoc(thread))).map((e) => (e.op as Extract<Op, { kind: "message.send" }>).message);
}

export function MessageThread({
  thread,
  title,
  me,
  partnerName,
  online,
  full = false,
}: {
  thread: string;
  title: string;
  me: string;
  partnerName: string;
  online: boolean;
  /** Fills the screen (Together › Chat) instead of the compact strip. */
  full?: boolean;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [pending, setPending] = useState<NewMessage[]>([]);
  const [seenAt, setSeenAt] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string>();
  const [draft, setDraft] = useState("");
  const [tall, setTall] = useState(false);
  const marked = useRef(0);
  const end = useRef<HTMLLIElement>(null);

  const load = useCallback(async () => {
    try {
      const page = await api.messages(thread);
      setMessages((cur) => mergeMessages(cur, page.messages));
      setSeenAt(page.partner_read_at);
      setPending(stillPending(await queued(thread), page.messages));
      setError(undefined);
      const last = page.messages.filter((m) => m.author_id !== me).at(-1);
      if (last && last.created_at > marked.current) {
        marked.current = last.created_at;
        await api.markRead(thread, last.created_at);
        window.dispatchEvent(new Event(UNREAD_EVENT));
      }
    } catch (e) {
      reportIfUnauthorized(e);
      if (e instanceof ApiError) setError(messageError(e.code));
      else if (!isNetworkError(e)) setError("Couldn't load messages. Try again.");
      setPending(await queued(thread));
    } finally {
      setLoaded(true);
    }
  }, [thread, me]);

  useEffect(() => {
    setMessages([]);
    setLoaded(false);
    marked.current = 0;
  }, [thread]);

  useEffect(() => {
    if (!online) {
      void queued(thread).then(setPending);
      return;
    }
    void load();
    const timer = window.setInterval(() => document.visibilityState === "visible" && void load(), 10_000);
    window.addEventListener(SYNCED_EVENT, load);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(SYNCED_EVENT, load);
    };
  }, [online, thread, load]);

  // Braces: newer Chrome returns a Promise from scrollIntoView, which React would call as a cleanup.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages.length, pending.length]);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const body = draft.trim();
    if (!body) return;
    const message = { thread, body, client_id: clientId() };
    setDraft("");
    setError(undefined);
    const db = await localDb();
    if (navigator.onLine && (await db.outbox()).length === 0) {
      try {
        const m = await api.sendMessage(message);
        setMessages((cur) => mergeMessages(cur, [m]));
        return;
      } catch (err) {
        if (!isNetworkError(err)) {
          reportIfUnauthorized(err);
          setError(err instanceof ApiError ? messageError(err.code) : "Couldn't send. Try again.");
          setDraft(body);
          return;
        }
      }
    }
    // Offline, or behind other queued changes: keep order and send on reconnect.
    await db.enqueue({ kind: "message.send", message } satisfies Op, messageDoc(thread));
    setPending((cur) => [...cur, message]);
    window.dispatchEvent(new Event(OUTBOX_EVENT));
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void send();
    if (e.key === "Enter" && !e.shiftKey) e.preventDefault();
  };

  const lastMine = messages.filter((m) => m.author_id === me).at(-1);
  const label = thread === CHAT ? `Message ${partnerName}` : "Add a comment";

  return (
    <Panel
      title={title}
      actions={
        thread === CHAT ? (full ? undefined : (
          <button type="button" className="text-sm text-link underline" aria-expanded={tall} onClick={() => setTall(!tall)}>
            {tall ? "Compact" : "Expand"}
          </button>)
        ) : (
          <a className="text-sm text-link underline" href="#/together/chat?thread=chat">Back to chat</a>
        )
      }
    >
      {/* Compact chat (D-063, M7): a short strip by default, so the dashboard stays in view. */}
      <ol aria-label={title} aria-live="polite" className={`flex ${full ? "h-[max(16rem,calc(100dvh-30rem))] lg:h-[max(18rem,calc(100dvh-25.5rem))]" : tall ? "max-h-96" : "max-h-44"} flex-col gap-2 overflow-y-auto`}>
        {!loaded && online && <li className="text-sm text-muted">Loading…</li>}
        {loaded && messages.length === 0 && pending.length === 0 && !error && (
          <li className="text-sm text-muted">{thread === CHAT ? `No messages yet. Say hi to ${partnerName}.` : "No comments yet."}</li>
        )}
        {!online && messages.length === 0 && <li className="text-sm text-muted">You're offline. Messages you send now go out when you're back.</li>}
        {messages.map((m) => {
          const mine = m.author_id === me;
          return (
            <li key={m.id} className={`flex max-w-[85%] flex-col gap-0.5 ${mine ? "self-end items-end" : "self-start"}`}>
              <p className={`whitespace-pre-wrap break-words rounded-lg border-2 px-3 py-2 text-[15px] ${mine ? "border-edge" : "border-edge bg-sunken"}`}>{m.body}</p>
              <span className="font-mono text-xs text-muted">
                {mine ? "You" : partnerName} · {time(m.created_at)}
                {m === lastMine && seenAt !== null && seenAt >= m.created_at ? " · Seen" : ""}
              </span>
            </li>
          );
        })}
        {pending.map((p) => (
          <li key={p.client_id} className="flex max-w-[85%] flex-col items-end gap-0.5 self-end">
            <p className="whitespace-pre-wrap break-words rounded-lg border-2 border-dashed border-edge px-3 py-2 text-[15px] text-muted">{p.body}</p>
            <span className="font-mono text-xs text-muted">Waiting to send</span>
          </li>
        ))}
        <li ref={end} aria-hidden />
      </ol>
      {error && (
        <p role="alert" className="mt-2 text-sm text-bad">
          {error}
        </p>
      )}
      <form onSubmit={(e) => void send(e)} className="mt-3 flex items-end gap-2">
        <textarea
          aria-label={label}
          placeholder={label}
          rows={2}
          maxLength={BODY_MAX}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          className={`${inputClass} flex-1 resize-none py-2`}
        />
        <Button type="submit" variant="primary" disabled={!draft.trim()}>
          Send
        </Button>
      </form>
    </Panel>
  );
}
