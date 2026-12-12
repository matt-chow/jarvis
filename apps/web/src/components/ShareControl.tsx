import { useEffect, useState } from "react";
import { useOnline } from "../hooks/useOnline";
import { reportIfUnauthorized } from "../hooks/useSession";
import { api, ApiError, type Level, type Share, type ShareKind } from "../lib/api";
import { levelMessage } from "../lib/together";

// Who sees an item (D-063): Private (only you), Visible (your partner reads
// it), Together (joint). Private↔Visible applies at once; joining or leaving
// Together is asked of the partner.

let cache: { at: number; shares: Promise<Share[]> } | undefined;
const shares = () => {
  if (!cache || Date.now() - cache.at > 30_000) cache = { at: Date.now(), shares: api.myShares().catch(() => []) };
  return cache.shares;
};

const LEVELS: readonly [Level, string][] = [
  ["private", "Private"],
  ["visible", "Visible"],
  ["together", "Together"],
];

// Personal kinds the partner may read but never co-own (core `Kind::joinable`).
const VISIBLE_ONLY: ReadonlySet<ShareKind> = new Set(["note", "reminder", "journal", "inbox"]);

/** `summary`: a field the partner can be shown without (habits: the days, keeping the streak). */
export function ShareControl({ kind, id, summary }: { kind: ShareKind; id: string; summary?: { field: string; label: string } }) {
  const online = useOnline();
  const [level, setLevel] = useState<Level>();
  const [omit, setOmit] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  useEffect(() => {
    if (!online) return;
    let live = true;
    void shares().then((list) => {
      const s = list.find((s) => s.kind === kind && s.item_id === id);
      if (!live) return;
      setLevel(s?.level ?? "private");
      setOmit(s?.omit ?? []);
    });
    return () => {
      live = false;
    };
  }, [kind, id, online]);
  if (level === undefined) return null;

  const choose = async (next: Level, nextOmit?: string[]) => {
    if ((next === level && !nextOmit) || busy) return;
    setBusy(true);
    setNote(undefined);
    try {
      const out = await api.setVisibility(kind, id, { level: next, omit: nextOmit });
      cache = undefined;
      if (nextOmit && out.status === "applied") setOmit(nextOmit);
      if (out.status === "applied") setLevel(out.level);
      else setNote(next === "together" ? "Asked your partner to make this joint." : "Asked your partner to end the joint item.");
    } catch (e) {
      reportIfUnauthorized(e);
      setNote(e instanceof ApiError ? levelMessage(e.code) : "Can't reach the server right now.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span role="radiogroup" aria-label="Who sees this" className="inline-flex overflow-hidden rounded-lg border-2 border-edge text-xs">
        {LEVELS.filter(([l]) => l !== "together" || !VISIBLE_ONLY.has(kind)).map(([l, label]) => (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={level === l}
            disabled={busy}
            onClick={() => void choose(l)}
            className={`min-h-8 px-2.5 ${level === l ? "bg-accent font-bold text-accent-ink" : "bg-panel text-muted hover:text-ink"} disabled:opacity-60`}
          >
            {label}
          </button>
        ))}
      </span>
      {level !== "private" && summary && (
        <label className="inline-flex items-center gap-1.5 text-xs text-muted">
          <input
            type="checkbox"
            className="size-4 accent-[var(--color-accent)]"
            checked={omit.includes(summary.field)}
            disabled={busy}
            onChange={(e) => void choose(level, e.target.checked ? [...omit, summary.field] : omit.filter((f) => f !== summary.field))}
          />
          {summary.label}
        </label>
      )}
      {level !== "private" && (
        <a href={`#/together/chat?thread=${kind}:${encodeURIComponent(id)}`} className="text-xs text-link underline">
          Comments
        </a>
      )}
      {note && (
        <span role="status" className="text-xs text-muted">
          {note}
        </span>
      )}
    </span>
  );
}
