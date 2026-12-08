import { useEffect, useState } from "react";
import { useOnline } from "../hooks/useOnline";
import { api, type Share } from "../lib/api";

// Private/Shared marker on a task or event (D-052). Everything starts
// private; sharing is proposed on the Together screen and the partner accepts.

let cache: { at: number; shares: Promise<Share[]> } | undefined;
const shares = () => {
  if (!cache || Date.now() - cache.at > 30_000) cache = { at: Date.now(), shares: api.myShares().catch(() => []) };
  return cache.shares;
};

export function ShareControl({ kind, id }: { kind: "task" | "event"; id: string }) {
  const online = useOnline();
  const [shared, setShared] = useState<boolean>();
  useEffect(() => {
    if (!online) return;
    let live = true;
    void shares().then((list) => live && setShared(list.some((s) => s.kind === kind && s.item_id === id)));
    return () => {
      live = false;
    };
  }, [kind, id, online]);
  if (shared === undefined) return null;
  return shared ? (
    <span className="inline-flex flex-wrap items-center gap-2">
      <a href="#/together" className="inline-flex items-center gap-1.5 rounded-full border border-accent px-2.5 py-1 text-xs text-accent">
        Shared · changes need your partner
      </a>
      <a href={`#/together?thread=${kind}:${encodeURIComponent(id)}`} className="text-xs text-accent underline">
        Comments
      </a>
    </span>
  ) : (
    <a href={`#/together?share=${kind}:${encodeURIComponent(id)}`} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs text-muted hover:text-ink">
      Private · share…
    </a>
  );
}
