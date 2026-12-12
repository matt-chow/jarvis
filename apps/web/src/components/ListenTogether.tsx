import { useCallback, useEffect, useRef, useState } from "react";
import { reportIfUnauthorized } from "../hooks/useSession";
import { api, ApiError, isNetworkError, type SharedItem } from "../lib/api";
import { clockOffset, correction, expectedSeconds, listenContentUrl, type ListenChange, type ListenSession, type ListenState } from "../lib/listen";
import { trackTitle } from "../lib/music";
import { useDevice } from "../lib/device";
import { Button, inputClass, Panel } from "./ui";
import { usePlayer } from "./Player";
import { Turntable } from "./Turntable";

// Listen Together (D-058): one queue of shared audio, one clock. Each device
// plays its own copy and steers it towards the shared position.

const POLL_MS = 3_000;

export function ListenTogether({
  shared,
  partnerName,
  online,
  onUnknownSong,
}: {
  shared: SharedItem[];
  partnerName: string;
  online: boolean;
  /** The queue names a song this screen hasn't loaded yet (shared since): reload the shared list. */
  onUnknownSong: () => Promise<void>;
}) {
  const player = usePlayer();
  const [device, setDevice] = useDevice();
  const audio = useRef<HTMLAudioElement>(null);
  const [session, setSession] = useState<ListenSession>();
  const offset = useRef(0);
  const [joined, setJoined] = useState(false);
  const soloPaused = useRef(false);
  // Playing your own music again (say from the mini-player) leaves the shared session on this device.
  useEffect(() => {
    if (player.playing && joined) {
      audio.current?.pause();
      setJoined(false);
      soloPaused.current = false;
    }
  }, [player.playing]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [pick, setPick] = useState("");

  const songs = shared.filter((s) => s.kind === "file" && String(s.item.content_type ?? "").startsWith("audio/"));
  const name = (id: string) => {
    const s = songs.find((x) => x.item_id === id);
    return s ? trackTitle(String(s.item.name ?? "")) : "Not shared any more";
  };

  const adopt = useCallback((st: ListenState, sentAt: number) => {
    offset.current = clockOffset(sentAt, Date.now(), st.now);
    setSession((cur) => (cur && cur.version > st.session.version ? cur : st.session));
  }, []);

  const load = useCallback(async () => {
    const sentAt = Date.now();
    try {
      adopt(await api.listen(), sentAt);
      setError(undefined);
    } catch (e) {
      reportIfUnauthorized(e);
      if (!isNetworkError(e)) setError(e instanceof ApiError && e.code === "no_partner" ? `Invite ${partnerName} to listen together.` : "Couldn't load the session.");
    }
  }, [adopt, partnerName]);

  useEffect(() => {
    if (!online) return;
    void load();
    const t = window.setInterval(() => document.visibilityState === "visible" && void load(), POLL_MS);
    return () => window.clearInterval(t);
  }, [online, load]);

  const change = async (c: Omit<ListenChange, "version">) => {
    if (!session) return;
    setBusy(true);
    const sentAt = Date.now();
    try {
      adopt(await api.changeListen({ ...c, version: session.version }), sentAt);
      setError(undefined);
    } catch (e) {
      reportIfUnauthorized(e);
      const body = e instanceof ApiError ? (e.body as Partial<ListenState> | undefined) : undefined;
      // Someone else pressed first: follow them rather than overriding.
      if (body?.session && body.now) adopt(body as ListenState, sentAt);
      else setError(isNetworkError(e) ? "You're offline." : "Couldn't change the session. Try again.");
    } finally {
      setBusy(false);
    }
  };

  // Once per session version, so an unshared song doesn't reload forever.
  const unknown = session?.queue.some((id) => !songs.some((s) => s.item_id === id)) ?? false;
  useEffect(() => {
    if (unknown) void onUnknownSong();
  }, [session?.version]);

  const current = session && session.queue.length > 0 ? session.queue[session.track] : undefined;
  const here = () => (audio.current ? Math.round(audio.current.currentTime * 1000) : 0);

  // Keep the local player on the shared clock.
  useEffect(() => {
    const el = audio.current;
    if (!el || !session || !joined || !current) return;
    const steer = () => {
      const expected = expectedSeconds(session, Date.now() + offset.current);
      if (!session.playing) {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - expected) > 0.25) el.currentTime = expected;
        return;
      }
      if (el.paused) void el.play().catch(() => setJoined(false));
      const fix = correction(el.currentTime, expected);
      if ("seek" in fix) el.currentTime = fix.seek;
      else el.playbackRate = fix.rate;
    };
    steer();
    const t = window.setInterval(steer, 1_000);
    return () => window.clearInterval(t);
  }, [session, joined, current]);

  // Volume stays on this device; the partner's player is untouched.
  useEffect(() => {
    if (audio.current) audio.current.volume = device.volume;
  }, [device.volume, current, joined]);

  const ended = () => {
    if (!session) return;
    const next = session.track + 1;
    void change(next < session.queue.length ? { track: next } : { track: 0, playing: false, position_ms: 0 });
  };

  if (!online) return <Panel title="Listen together"><p className="text-sm text-muted">Listening together needs a connection.</p></Panel>;

  return (
    <Panel title="Listen together">
      {current && <audio ref={audio} src={listenContentUrl(current)} preload="auto" onEnded={ended} onError={() => joined && setError("This track can't be played. Skip it or remove it.")} />}
      {!session ? (
        <p className="text-sm text-muted">{error ?? "Loading…"}</p>
      ) : (
        <div className="grid gap-6 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col items-start gap-3">
          <Turntable playing={!!current && session.playing} progress={0} label={current ? name(current) : ""} size={260} />
          <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-edge px-2.5 py-1 text-xs font-bold">
            <span aria-hidden className={`size-2 rounded-full border border-edge ${joined ? "bg-mint" : "bg-sunken"}`} />
            {joined ? `In sync with ${partnerName}` : "Solo · not listening here"}
          </span>
          <p className="text-sm" aria-live="polite">
            {current ? (
              <>
                {session.playing ? "Playing" : "Paused"}: <strong>{name(current)}</strong> ({session.track + 1} of {session.queue.length})
              </>
            ) : (
              "The queue is empty."
            )}
          </p>
          {current && (
            <div className="flex flex-wrap gap-2">
              {!joined ? (
                <Button
                  variant="primary"
                  onClick={() => {
                    // Solo switching (D-063, M7): pause your own music, keep its queue.
                    soloPaused.current = player.playing;
                    if (player.playing) player.toggle();
                    setJoined(true);
                  }}
                >
                  Join and listen
                </Button>
              ) : (
                <Button
                  onClick={() => {
                    audio.current?.pause();
                    setJoined(false);
                    if (soloPaused.current && player.current) player.toggle();
                    soloPaused.current = false;
                  }}
                >
                  {soloPaused.current ? "Back to my music" : "Stop listening here"}
                </Button>
              )}
              <Button disabled={busy} onClick={() => void change(session.playing ? { playing: false, position_ms: joined ? here() : undefined } : { playing: true })}>
                {session.playing ? "Pause for both" : "Play for both"}
              </Button>
              <Button disabled={busy || session.track === 0} onClick={() => void change({ track: session.track - 1 })}>
                Previous
              </Button>
              <Button disabled={busy || session.track + 1 >= session.queue.length} onClick={() => void change({ track: session.track + 1 })}>
                Next
              </Button>
            </div>
          )}
          {current && joined && (
            <label className="flex flex-col gap-1 text-sm text-muted">
              Volume on this device · {Math.round(device.volume * 100)}%
              <input type="range" min={0} max={1} step={0.05} value={device.volume} onChange={(e) => setDevice({ volume: Number(e.target.value) })} className="accent-ink" />
            </label>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <p className="label">Up next · {session.queue.length}</p>
          {session.queue.length > 0 && (
            <ol aria-label="Shared queue" className="flex flex-col divide-y divide-line text-sm">
              {session.queue.map((id, i) => (
                <li key={`${id}-${i}`} className="flex items-center gap-2 py-1.5">
                  <span className={`min-w-0 flex-1 truncate ${i === session.track ? "text-link" : ""}`}>
                    {i + 1}. {name(id)}
                  </span>
                  <Button
                    className="min-h-7 px-2 py-0 text-xs"
                    disabled={busy}
                    aria-label={`Remove “${name(id)}” from the queue`}
                    onClick={() => {
                      const queue = session.queue.filter((_, j) => j !== i);
                      // The server keeps the position while the same song stays current.
                      const track = i < session.track ? session.track - 1 : Math.min(session.track, Math.max(0, queue.length - 1));
                      void change({ queue, track });
                    }}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ol>
          )}
          {songs.length === 0 ? (
            <p className="text-sm text-muted">Share a song from <a className="text-link underline" href="#/music">Music</a> (Share… on a track) and once {partnerName} accepts it can go in the queue.</p>
          ) : (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (pick) void change({ queue: [...session.queue, pick] }).then(() => setPick(""));
              }}
            >
              <select aria-label="Song to add" className={`${inputClass} flex-1`} value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">Add a shared song…</option>
                {songs.map((s) => (
                  <option key={s.item_id} value={s.item_id}>
                    {trackTitle(String(s.item.name ?? ""))}
                  </option>
                ))}
              </select>
              <Button type="submit" disabled={busy || !pick || session.queue.length >= 100}>
                Add to queue
              </Button>
            </form>
          )}
          {error && (
            <p role="alert" className="text-sm text-bad">
              {error}
            </p>
          )}
          <p className="text-xs text-muted">Each of you streams your own copy; Directory keeps you within a second of each other.</p>
        </div>
        </div>
      )}
    </Panel>
  );
}
