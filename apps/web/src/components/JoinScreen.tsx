import { useState, type FormEvent } from "react";
import { api, ApiError, type SessionUser } from "../lib/api";
import { householdMessage } from "../lib/household";
import { creationRequest, describePasskeyError, encodeRegistration, passkeysSupported } from "../lib/webauthn";
import { deviceLabel, RememberMe } from "./AuthScreen";
import { Button, Panel } from "./ui";

// Joining as a partner through an invite link (D-051 slice 1b). Provisional
// layout (D-013): it mirrors the sign-in screen with the shared components.

interface Props {
  /** The invite secret from the link, if the link had a usable one. */
  invite?: string;
  /** Set when this browser is already signed in. */
  signedInAs?: string;
  onJoined: (user: SessionUser) => void;
  onLeave: () => void;
}

function describe(e: unknown): string {
  if (e instanceof ApiError) return householdMessage(e.code);
  return describePasskeyError(e);
}

export function JoinScreen({ invite, signedInAs, onJoined, onLeave }: Props) {
  const [name, setName] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const supported = passkeysSupported();

  const join = (e: FormEvent) => {
    e.preventDefault();
    if (!invite) return;
    setBusy(true);
    setError(undefined);
    void (async () => {
      try {
        const opts = await api.joinOptions(invite, name.trim());
        const cred = (await navigator.credentials.create(creationRequest(opts))) as PublicKeyCredential | null;
        if (!cred) throw new Error("No passkey was created.");
        onJoined(await api.joinVerify(encodeRegistration(opts.challengeId, cred, deviceLabel()), remember));
      } catch (err) {
        setError(describe(err));
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <p className="cursor mb-6 text-center font-mono text-sm font-semibold tracking-[0.25em]">DIRECTORY</p>
        {signedInAs ? (
          <Panel title="join as a partner">
            <p className="text-sm">
              This browser is signed in as <span className="font-medium">{signedInAs}</span>. To join with this invite, open the link in another
              browser or on your partner's device.
            </p>
            <Button className="mt-4" onClick={onLeave}>
              Go to Home
            </Button>
          </Panel>
        ) : !invite ? (
          <Panel title="join as a partner">
            <p className="text-sm">This link has no usable invite. Ask your partner to create a new one in Settings.</p>
            <Button className="mt-4" onClick={onLeave}>
              Go to sign in
            </Button>
          </Panel>
        ) : (
          <Panel title="join as a partner">
            <form onSubmit={join} className="flex flex-col gap-3">
              <p className="text-sm text-muted">
                You've been invited to share this Directory. You'll get your own account and sign in with your own passkey (Face ID, Touch ID,
                Windows Hello, or a security key). Your things stay private to you.
              </p>
              <label className="flex flex-col gap-1">
                <span className="label">your name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={64}
                  autoComplete="name"
                  className="min-h-10 rounded-md border-2 border-edge bg-panel px-3 text-sm focus:outline-none focus:shadow-[3px_3px_0_0_var(--edge)]"
                />
              </label>
              <RememberMe checked={remember} onChange={setRemember} />
              <Button type="submit" variant="primary" disabled={busy || !supported}>
                {busy ? "Waiting for passkey…" : "Create passkey and join"}
              </Button>
            </form>
          </Panel>
        )}
        {!supported && invite && !signedInAs && (
          <p className="mt-3 text-sm text-bad">This browser can't use passkeys here. Use a current browser over HTTPS.</p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-bad">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
