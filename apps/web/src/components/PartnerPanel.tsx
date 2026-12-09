import { useCallback, useEffect, useState } from "react";
import { reportIfUnauthorized } from "../hooks/useSession";
import { api, ApiError, isNetworkError, type InviteInfo, type Member } from "../lib/api";
import { formatDate } from "../lib/format";
import { householdMessage, inviteLink, partnerPanelState } from "../lib/household";
import { Button, Panel, StatusChip } from "./ui";

// Settings › Partner (D-051 slice 1b): invite one partner, see who's in the
// household, remove the partner. Sharing comes in a later slice.

const small = "min-h-7 px-2 text-[10px]";

function describe(e: unknown): string {
  if (e instanceof ApiError) return householdMessage(e.code);
  if (isNetworkError(e)) return "Can't reach the server right now.";
  return "Something went wrong. Try again.";
}

export function PartnerPanel({ online }: { online: boolean }) {
  const [members, setMembers] = useState<Member[]>();
  const [invites, setInvites] = useState<InviteInfo[]>();
  const [link, setLink] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    setDone(undefined);
    try {
      await fn();
    } catch (e) {
      reportIfUnauthorized(e);
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const fetchAll = useCallback(async () => {
    const list = await api.members();
    setMembers(list);
    const me = list.find((m) => m.you);
    setInvites(me?.role === "owner" ? await api.invites() : []);
  }, []);
  const load = useCallback(() => run(fetchAll), [run, fetchAll]);

  useEffect(() => {
    if (online) void load();
  }, [online, load]);

  const state = partnerPanelState(members, invites, Date.now());

  const createInvite = () =>
    run(async () => {
      const made = await api.createInvite();
      setLink(inviteLink(location.origin, made.secret));
      setCopied(false);
      setInvites(await api.invites());
    });

  const revoke = (id: string) =>
    run(async () => {
      await api.revokeInvite(id);
      setLink(undefined);
      setInvites(await api.invites());
      setDone("Invite cancelled. The link no longer works.");
    });

  const remove = (m: Member) =>
    run(async () => {
      await api.removeMember(m.id);
      setConfirmRemove(false);
      await fetchAll();
      setDone(`${m.display_name} was removed. Their passkeys and sign-ins no longer work.`);
    });

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Panel title="partner">
      <p className="text-sm text-muted">
        Invite one partner to use this Directory with their own passkey. Each of you keeps your own things private; sharing comes in a later
        update.
      </p>

      {!online && !members && <p className="mt-3 text-sm text-muted">Connect to the internet to manage your partner.</p>}
      {online && state.kind === "loading" && !error && <p className="mt-3 text-sm text-muted">Loading…</p>}

      {members && members.length > 0 && (
        <ul className="mt-3 divide-y divide-line" aria-label="Members">
          {members.map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">
                  {m.display_name}
                  {m.you ? " (you)" : ""}
                </span>
                <span className="font-mono text-[11px] text-muted">joined {formatDate(m.joined_at)}</span>
              </span>
              <StatusChip tone={m.role === "owner" ? "ok" : "idle"} label="role" value={m.role} />
            </li>
          ))}
        </ul>
      )}

      {state.kind === "invite" && (
        <div className="mt-3">
          {state.active ? (
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip tone="warn" label="invite" value={`expires ${formatDate(state.active.expires_at)}`} />
              <Button className={small} disabled={busy || !online} onClick={() => void createInvite()}>
                New link
              </Button>
              <Button variant="danger" className={small} disabled={busy || !online} onClick={() => void revoke(state.active!.id)}>
                Cancel invite
              </Button>
            </div>
          ) : (
            <Button variant="primary" disabled={busy || !online} onClick={() => void createInvite()}>
              Invite your partner
            </Button>
          )}
          {link && (
            <div role="status" className="mt-3 rounded-lg border-2 border-edge bg-sunken/60 p-3">
              <p className="text-sm">Send this link to your partner. It works once, for 7 days, and won't be shown again.</p>
              <code className="mt-2 block font-code text-xs break-all select-all">{link}</code>
              <div className="mt-2 flex gap-2">
                <Button className={small} onClick={() => void copy()}>
                  {copied ? "Copied" : "Copy link"}
                </Button>
                <Button className={small} onClick={() => setLink(undefined)}>
                  Done
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {state.kind === "partnered" && (
        <div className="mt-3">
          {confirmRemove ? (
            <div role="alertdialog" aria-label="Remove partner" className="rounded-lg border-2 border-bad p-3">
              <p className="text-sm">
                Remove {state.partner.display_name}? Their passkeys, sign-ins, and device tokens stop working. Their own items stay in the
                database, private to them.
              </p>
              <div className="mt-2 flex gap-2">
                <Button variant="danger" className={small} disabled={busy} onClick={() => void remove(state.partner)}>
                  Remove partner
                </Button>
                <Button className={small} onClick={() => setConfirmRemove(false)}>
                  Keep
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="danger" className={small} disabled={busy || !online} onClick={() => setConfirmRemove(true)}>
              Remove partner…
            </Button>
          )}
        </div>
      )}

      {state.kind === "member" && state.owner && (
        <p className="mt-3 text-sm text-muted">{state.owner.display_name} manages invites and members.</p>
      )}

      {done && (
        <p role="status" className="mt-3 text-sm text-ok">
          {done}
        </p>
      )}
      {error && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-bad">
            {error}
          </p>
          <Button className={small} disabled={busy || !online} onClick={() => void load()}>
            Try again
          </Button>
        </div>
      )}
    </Panel>
  );
}
