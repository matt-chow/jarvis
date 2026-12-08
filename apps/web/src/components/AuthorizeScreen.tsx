import { useEffect, useState } from "react";
import { api, type AssistantScope, type OAuthConsent } from "../lib/api";
import { Button, Panel } from "./ui";

/** `#/authorize?…` (D-055): the passkey-signed-in partner connects Claude or ChatGPT. */
export const isAuthorizeRoute = (hash: string): boolean => /^#?\/authorize\?/.test(hash);

export function AuthorizeScreen({ hash, userName, onLeave }: { hash: string; userName: string; onLeave: () => void }) {
  const query = hash.replace(/^#?\/authorize\?/, "");
  const params = new URLSearchParams(query);
  const [consent, setConsent] = useState<OAuthConsent | null>(null);
  const [write, setWrite] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.oauthConsent(query).then(
      (c) => {
        setConsent(c);
        setWrite(c.scopes.includes("write"));
      },
      (e: unknown) => setError(e instanceof Error ? e.message : "This connection request can't be used. Start again from the assistant."),
    );
  }, [query]);

  const leave = (url: string) => {
    // The redirect goes back to the assistant (validated against its registration).
    window.location.assign(url);
  };

  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      const scopes: AssistantScope[] = write ? ["read", "write"] : ["read"];
      const { redirect } = await api.oauthApprove({
        client_id: params.get("client_id") ?? "",
        redirect_uri: params.get("redirect_uri") ?? "",
        code_challenge: params.get("code_challenge") ?? "",
        code_challenge_method: params.get("code_challenge_method") ?? "",
        scope: params.get("scope") ?? "",
        state: params.get("state") ?? "",
        scopes,
      });
      leave(redirect);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't connect. Try again.");
      setBusy(false);
    }
  };

  const deny = () => {
    if (!consent) return onLeave();
    const url = new URL(consent.redirect_uri);
    url.searchParams.set("error", "access_denied");
    const state = params.get("state");
    if (state) url.searchParams.set("state", state);
    leave(url.toString());
  };

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <p className="cursor mb-6 text-center font-mono text-sm font-semibold tracking-[0.25em]">DIRECTORY</p>
        <Panel title="connect an assistant">
          {error ? (
            <>
              <p role="alert" className="text-sm text-bad">{error}</p>
              <Button className="mt-4" onClick={onLeave}>
                Back to Directory
              </Button>
            </>
          ) : !consent ? (
            <p className="text-sm text-muted">Checking the request…</p>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-sm">
                <span className="font-semibold">{consent.client_name}</span> wants to use Directory as <span className="font-semibold">{userName}</span>.
              </p>
              <ul className="list-disc pl-5 text-sm text-muted">
                <li>Read your tasks, events, reminders, notes, projects, budget, and what you share with your partner.</li>
                {write && <li>Add and change your tasks, events, reminders, notes, and inbox, and propose things to your partner.</li>}
                <li>Never delete, never see your files or settings, and never approve anything for you or your partner.</li>
              </ul>
              {consent.scopes.includes("write") && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={write} onChange={(e) => setWrite(e.target.checked)} />
                  Allow changes (leave off for read-only)
                </label>
              )}
              <p className="text-xs text-muted">You can disconnect it any time in Settings › Connected assistants.</p>
              <div className="mt-1 flex flex-wrap gap-2">
                <Button variant="primary" disabled={busy} onClick={() => void approve()}>
                  Allow
                </Button>
                <Button disabled={busy} onClick={deny}>
                  Deny
                </Button>
              </div>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
