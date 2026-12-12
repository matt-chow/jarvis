import { useEffect, useState } from "react";
import { useUnread } from "../hooks/useUnread";
import { api, type Member } from "../lib/api";
import { CHAT, unreadFor } from "../lib/messages";
import { MessageThread } from "./MessageThread";

/** Partner chat from anywhere (D-064): a corner button and a small panel, wide screens only; phones use Together › Chat. */
export function ChatDock({ me, online }: { me: string; online: boolean }) {
  const [partner, setPartner] = useState<Member>();
  const [open, setOpen] = useState(false);
  const n = unreadFor(useUnread(), CHAT);
  useEffect(() => {
    api.members().then((m) => setPartner(m.find((x) => x.id !== me)), () => undefined);
  }, [me]);
  if (!partner) return null;
  return (
    <div className="fixed bottom-4 left-4 z-20 hidden w-96 flex-col gap-2 lg:flex">
      {open && <MessageThread thread={CHAT} title={`Chat with ${partner.display_name}`} me={me} partnerName={partner.display_name} online={online} />}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="press self-start rounded-full border-2 border-edge bg-panel px-4 py-2 text-sm font-bold shadow-[var(--hard)]"
      >
        {open ? "Close chat" : `Chat with ${partner.display_name}`}
        {!open && n > 0 && <span className="ml-2 rounded-full bg-pink px-1.5 font-mono text-xs">{n}</span>}
      </button>
    </div>
  );
}
