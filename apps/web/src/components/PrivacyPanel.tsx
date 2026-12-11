import { useCallback, useEffect, useState } from "react";
import { usePreferences } from "../hooks/usePreferences";
import { reportIfUnauthorized } from "../hooks/useSession";
import { api, ApiError, isNetworkError, type Level, type PrivacySummary, type ShareKind } from "../lib/api";
import { formatDate } from "../lib/format";
import { defaultLevel, EXCEPTION_REASON, levelMessage, PRIVACY_MODULES } from "../lib/together";
import { Button, Panel } from "./ui";

// Settings › Privacy (D-063): who sees new items per module, the one-time
// move of older items to Visible (with undo), and bulk changes.

const label = (kind: string) => PRIVACY_MODULES.find((m) => m.kind === kind)?.label ?? kind;
const small = "min-h-7 px-2 text-[10px]";

export function PrivacyPanel({ online }: { online: boolean }) {
  const { prefs, update } = usePreferences(online);
  const [summary, setSummary] = useState<PrivacySummary>();
  const [confirm, setConfirm] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();

  useEffect(() => {
    if (!online) return;
    void api.privacy().then(setSummary, reportIfUnauthorized);
  }, [online]);

  const run = useCallback(async (fn: () => Promise<string>) => {
    setBusy(true);
    setError(undefined);
    setDone(undefined);
    setConfirm(undefined);
    try {
      setDone(await fn());
    } catch (e) {
      reportIfUnauthorized(e);
      setError(e instanceof ApiError ? levelMessage(e.code) : isNetworkError(e) ? "Can't reach the server right now." : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }, []);

  const setDefault = (kind: ShareKind, level: Level) => void update((p) => ({ privacy: { ...p.privacy, [kind]: level } }));
  const bulk = (kind: ShareKind, level: "private" | "visible") =>
    run(async () => {
      const { changed } = await api.bulkPrivacy(kind, level);
      return `${label(kind)}: ${changed} item${changed === 1 ? "" : "s"} now ${level}.`;
    });
  const undo = () =>
    run(async () => {
      setSummary(await api.rollbackPrivacy());
      return "Older items are private again, except ones you changed since.";
    });

  const moved = summary ? Object.entries(summary.visible) : [];
  const total = moved.reduce((n, [, c]) => n + c, 0);

  return (
    <Panel title="privacy" className="lg:col-span-2">
      <p className="text-sm text-muted">
        Private: only you. Visible: your partner can read it and comment, never edit. Together: joint, and big changes ask both of you. Money, notes,
        journal, reminders, inbox and files stay private unless you share them.
      </p>
      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted">
            <th className="py-1 font-normal">New items in</th>
            <th className="py-1 font-normal">Start as</th>
            <th className="py-1 font-normal">Every existing item</th>
          </tr>
        </thead>
        <tbody>
          {PRIVACY_MODULES.map((m) => (
            <tr key={m.kind} className="border-t-2 border-line">
              <td className="py-2">{m.label}</td>
              <td className="py-2">
                <select
                  aria-label={`${m.label}: new items start as`}
                  value={defaultLevel(m.kind, prefs?.privacy)}
                  onChange={(e) => setDefault(m.kind, e.target.value as Level)}
                  className="rounded-lg border-2 border-edge bg-panel px-2 py-1"
                >
                  <option value="private">Private</option>
                  <option value="visible">Visible</option>
                  <option value="together">Together</option>
                </select>
              </td>
              <td className="py-2">
                {confirm === m.kind ? (
                  <span className="inline-flex flex-wrap gap-1">
                    <Button className={small} disabled={busy || !online} onClick={() => void bulk(m.kind, "private")}>
                      Make all private
                    </Button>
                    <Button className={small} disabled={busy || !online} onClick={() => void bulk(m.kind, "visible")}>
                      Make all visible
                    </Button>
                    <Button variant="ghost" className={small} onClick={() => setConfirm(undefined)}>
                      Cancel
                    </Button>
                  </span>
                ) : (
                  <Button variant="ghost" className={small} disabled={!online} onClick={() => setConfirm(m.kind)}>
                    Change all…
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-muted">Changing all leaves joint items as they are.</p>

      {summary?.ran_at != null && (
        <div className="mt-4 border-t-2 border-line pt-3 text-sm">
          <p>
            On {formatDate(summary.ran_at)}, {total} older item{total === 1 ? "" : "s"} became visible
            {moved.length > 0 && ` (${moved.map(([k, c]) => `${label(k)} ${c}`).join(", ")})`}.
            {summary.rolled_back_at != null && ` Undone on ${formatDate(summary.rolled_back_at)}.`}
          </p>
          {summary.exceptions.length > 0 && (
            <details className="mt-1">
              <summary className="cursor-pointer text-muted">{summary.exceptions.length} kept private on purpose</summary>
              <ul className="mt-1 list-disc pl-5 text-muted">
                {summary.exceptions.map((x) => (
                  <li key={`${x.kind}:${x.item_id}`}>
                    A {label(x.kind).toLowerCase()} item: {EXCEPTION_REASON[x.reason] ?? x.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {summary.rolled_back_at == null && total > 0 && (
            <Button className="mt-2" disabled={busy || !online} onClick={() => void undo()}>
              Undo the move
            </Button>
          )}
        </div>
      )}
      {!online && <p className="mt-2 text-sm text-muted">Privacy changes need a connection.</p>}
      {done && (
        <p role="status" className="mt-2 text-sm text-ok">
          {done}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-bad">
          {error}
        </p>
      )}
    </Panel>
  );
}
