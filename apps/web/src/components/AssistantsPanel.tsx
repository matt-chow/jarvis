import { useCallback, useEffect, useState } from "react";
import { reportIfUnauthorized } from "../hooks/useSession";
import { api, type AssistantGrant } from "../lib/api";
import { formatDate } from "../lib/format";
import { Button, Empty, Panel } from "./ui";

/** Settings › Connected assistants (D-055): Claude or ChatGPT over MCP, one connection per partner. */
export function AssistantsPanel({ online }: { online: boolean }) {
  const [grants, setGrants] = useState<AssistantGrant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `${location.origin}/mcp`;

  const load = useCallback(async () => {
    try {
      setGrants(await api.assistants());
      setError(null);
    } catch (e) {
      reportIfUnauthorized(e);
      setError(online ? "Couldn't load connected assistants." : "Unavailable offline.");
    }
  }, [online]);
  useEffect(() => void load(), [load]);

  const disconnect = async (id: string) => {
    setBusy(true);
    try {
      await api.disconnectAssistant(id);
      await load();
    } catch (e) {
      reportIfUnauthorized(e);
      setError("Couldn't disconnect. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const small = "min-h-7 px-2 text-[10px]";
  return (
    <Panel title={`connected assistants${grants ? ` · ${grants.length}` : ""}`} className="lg:col-span-2">
      <p className="text-sm text-muted">
        Ask Directory from Claude or ChatGPT. Add a custom connector with this address and sign in with your passkey when it asks. Your partner
        connects their own. Changes to shared things still wait for your partner, and an assistant can never approve.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 rounded-lg border-2 border-edge bg-sunken/40 px-3 py-2 font-code text-xs break-all select-all">{url}</code>
        <Button className={small} onClick={() => void navigator.clipboard?.writeText(url)}>
          Copy
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted">
        Claude: Settings › Connectors › Add custom connector. ChatGPT: Settings › Apps &amp; Connectors › Create (developer mode).
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm text-bad">
          {error}
        </p>
      )}
      {grants && grants.length === 0 && (
        <div className="mt-3">
          <Empty title="No assistants connected">Nothing can reach your planner from outside the app.</Empty>
        </div>
      )}
      {grants && grants.length > 0 && (
        <ul className="mt-3 divide-y divide-line">
          {grants.map((g) => (
            <li key={g.id} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{g.client_name}</span>
                <span className="font-mono text-[11px] text-muted">
                  {g.scopes.includes("write") ? "read and change" : "read only"} · connected {formatDate(g.created_at)}
                  {g.last_used_at ? ` · used ${formatDate(g.last_used_at)}` : " · never used"}
                </span>
              </span>
              <Button variant="danger" className={small} disabled={busy || !online} onClick={() => void disconnect(g.id)}>
                Disconnect
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
