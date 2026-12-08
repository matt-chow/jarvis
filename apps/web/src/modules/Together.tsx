import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Empty, inputClass, Panel, StatusChip } from "../components/ui";
import { useHashParam } from "../hooks/useHashParam";
import { reportIfUnauthorized } from "../hooks/useSession";
import { api, ApiError, isNetworkError, type Member, type Proposal, type SharedItem, type Slot, type TogetherOverview } from "../lib/api";
import type { CalendarEvent } from "../lib/calendar";
import { localDate, type Task } from "../lib/tasks";
import { COUNTER_FIELDS, describeProposal, eventFromSlot, inbox, slotLabel, togetherMessage, type SharedKind } from "../lib/together";
import type { ModuleProps } from "../App";

// Together (D-052): what you share with your partner, proposals waiting for
// either of you, and free time you both have. Nothing is shared until its
// owner proposes it and the partner accepts.

function describe(e: unknown): string {
  if (e instanceof ApiError) return togetherMessage(e.code);
  if (isNetworkError(e)) return "Can't reach the server right now.";
  return "Something went wrong. Try again.";
}

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export function Together({ online }: ModuleProps) {
  const [data, setData] = useState<TogetherOverview>();
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [o, m] = await Promise.all([api.together(), api.members()]);
      setData(o);
      setMembers(m);
      setError(undefined);
    } catch (e) {
      reportIfUnauthorized(e);
      setError(describe(e));
    }
  }, []);

  useEffect(() => {
    if (online) void load();
  }, [online, load]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setError(undefined);
    setDone(undefined);
    try {
      await fn();
      setDone(ok);
    } catch (e) {
      reportIfUnauthorized(e);
      setError(describe(e));
    } finally {
      setBusy(false);
      await load();
    }
  };

  const name = (id: string | null | undefined) => members.find((m) => m.id === id)?.display_name ?? "Your partner";

  if (!online && !data) {
    return (
      <Panel title="Together">
        <Empty title="You're offline">Shared items and proposals load when you're back online.</Empty>
      </Panel>
    );
  }
  if (!data) {
    return (
      <Panel title="Together">
        {error ? (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="text-sm text-bad">{error}</p>
            <Button onClick={() => void load()}>Try again</Button>
          </div>
        ) : (
          <p className="text-sm text-muted">Loading…</p>
        )}
      </Panel>
    );
  }
  if (!data.partner) {
    return (
      <Panel title="Together">
        <Empty title="Just you for now" action={<a className="text-accent underline" href="#/settings">Invite your partner in Settings</a>}>
          Together shows what you choose to share with your partner, changes waiting for either of you, and times you're both free.
        </Empty>
      </Panel>
    );
  }

  const partnerName = name(data.partner);
  const { forMe, waiting, recent } = inbox(data);
  const myZone = data.zones.find((z) => z.user_id === data.me)?.timezone ?? null;

  return (
    <div className="grid gap-[var(--gap)] lg:grid-cols-2">
      {(error || done) && (
        <p role={error ? "alert" : "status"} className={`lg:col-span-2 rounded-sm border px-3 py-2 text-sm ${error ? "border-bad text-bad" : "border-line text-ok"}`}>
          {error ?? done}
        </p>
      )}

      <Panel title={`Waiting for you · ${forMe.length}`} className="lg:col-span-2">
        {forMe.length === 0 ? (
          <p className="text-sm text-muted">Nothing to answer. {partnerName}'s proposals show up here.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {forMe.map((p) => (
              <ProposalRow key={p.id} p={p} shared={data.shared} from={name(p.proposer_id)} busy={busy || !online} run={run} />
            ))}
          </ul>
        )}
      </Panel>

      <Panel title={`Shared · ${data.shared.length}`}>
        {data.shared.length === 0 ? (
          <Empty title="Nothing shared yet">Share a task or event below. {partnerName} sees it once they accept.</Empty>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {data.shared.map((s) => (
              <SharedRow key={`${s.kind}:${s.item_id}`} s={s} owner={s.mine ? "You" : partnerName} busy={busy || !online} run={run} />
            ))}
          </ul>
        )}
      </Panel>

      <Panel title={`Waiting for ${partnerName} · ${waiting.length}`}>
        {waiting.length === 0 ? (
          <p className="text-sm text-muted">Nothing waiting. Changes you make to shared items wait here until {partnerName} answers.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {waiting.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="flex-1">{describeProposal(p, data.shared)}</span>
                <Button variant="ghost" disabled={busy || !online} onClick={() => void run(() => api.decideProposal(p.id, "withdraw"), "Withdrawn.")}>
                  Withdraw
                </Button>
              </li>
            ))}
          </ul>
        )}
        {recent.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-muted">Recently decided</summary>
            <ul className="mt-2 flex flex-col gap-1">
              {recent.map((p) => (
                <li key={p.id} className="flex gap-2">
                  <span className="flex-1">{describeProposal(p, data.shared)}</span>
                  <span className="font-mono text-xs text-muted">{p.status}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Panel>

      <ShareSomething shared={data.shared} partnerName={partnerName} busy={busy || !online} run={run} />
      <FindTime myZone={myZone} partnerName={partnerName} busy={busy || !online} run={run} />

      <Panel title="Your time zone" className="lg:col-span-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <StatusChip tone={myZone ? "ok" : "warn"} label="Home zone" value={myZone ?? "not set"} />
          {myZone !== deviceZone() && (
            <Button disabled={busy || !online} onClick={() => void run(() => api.setHomeZone(deviceZone()), "Time zone saved.")}>
              Use {deviceZone()}
            </Button>
          )}
          <span className="text-muted">Free-time matching uses each partner's home zone (UTC until set).</span>
        </div>
      </Panel>
    </div>
  );
}

type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

function ProposalRow({ p, shared, from, busy, run }: { p: Proposal; shared: SharedItem[]; from: string; busy: boolean; run: Run }) {
  const [countering, setCountering] = useState(false);
  const kind = p.kind as SharedKind;
  const fields = COUNTER_FIELDS[kind] ?? [];
  const base = { ...(shared.find((s) => s.kind === p.kind && s.item_id === p.item_id)?.item ?? {}), ...(p.payload.item ?? {}) };
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f, typeof base[f] === "string" ? (base[f] as string) : ""])));
  const [note, setNote] = useState("");
  const canCounter = fields.length > 0 && (p.action === "create" || p.action === "update");

  return (
    <li className="rounded-md border border-line p-3">
      <p className="text-sm">{describeProposal(p, shared)}</p>
      <p className="mt-1 text-xs text-muted">
        From {from}
        {p.note ? ` · “${p.note}”` : ""}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy} onClick={() => void run(() => api.decideProposal(p.id, "accept"), "Accepted.")}>
          Accept
        </Button>
        <Button disabled={busy} onClick={() => void run(() => api.decideProposal(p.id, "decline"), "Declined.")}>
          Decline
        </Button>
        {canCounter && (
          <Button variant="ghost" disabled={busy} aria-expanded={countering} onClick={() => setCountering((v) => !v)}>
            Suggest a change
          </Button>
        )}
      </div>
      {countering && (
        <form
          className="mt-3 grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const item = Object.fromEntries(Object.entries(draft).filter(([k, v]) => v !== (base[k] ?? "")));
            void run(() => api.counterProposal(p.id, item, note), "Sent back with your change.");
          }}
        >
          {fields.map((f) => (
            <label key={f} className="flex flex-col gap-1 text-xs text-muted">
              <span className="first-letter:uppercase">{f.replace(/_/g, " ")}</span>
              <input
                className={inputClass}
                type={f.endsWith("date") ? "date" : f.endsWith("time") ? "time" : "text"}
                value={draft[f]}
                onChange={(e) => setDraft((d) => ({ ...d, [f]: e.target.value }))}
              />
            </label>
          ))}
          <label className="flex flex-col gap-1 text-xs text-muted sm:col-span-2">
            Note
            <input className={inputClass} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="sm:col-span-2">
            <Button type="submit" variant="primary" disabled={busy}>
              Send suggestion
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}

function SharedRow({ s, owner, busy, run }: { s: SharedItem; owner: string; busy: boolean; run: Run }) {
  const item = s.item;
  const title = typeof item.title === "string" ? item.title : "(untitled)";
  const done = item.status === "done";
  const when =
    s.kind === "event"
      ? `${String(item.start_date ?? "")}${item.start_time ? ` ${String(item.start_time)}` : ""}${item.timezone ? ` (${String(item.timezone)})` : ""}`
      : item.due_date
        ? `Due ${String(item.due_date)}`
        : "";
  return (
    <li className="flex flex-wrap items-center gap-3 py-2 text-sm">
      {s.kind === "task" ? (
        <input
          type="checkbox"
          className="size-5 accent-[var(--color-accent)]"
          aria-label={`${done ? "Reopen" : "Check off"} ${title}`}
          checked={done}
          disabled={busy}
          onChange={() => void run(() => api.sharedTaskStatus(s.item_id, done ? "open" : "done"), done ? "Reopened." : "Checked off.")}
        />
      ) : (
        <span aria-hidden className="font-mono text-xs text-muted">EVT</span>
      )}
      <span className={`flex-1 ${done ? "text-muted line-through" : ""}`}>
        {title}
        {when && <span className="ml-2 font-mono text-xs text-muted">{when}</span>}
      </span>
      <span className="text-xs text-muted">{owner}</span>
      <Button
        variant="ghost"
        disabled={busy}
        onClick={() => void run(() => api.propose({ action: "unshare", kind: s.kind, item_id: s.item_id }), "Proposed to stop sharing.")}
      >
        Stop sharing
      </Button>
    </li>
  );
}

function ShareSomething({ shared, partnerName, busy, run }: { shared: SharedItem[]; partnerName: string; busy: boolean; run: Run }) {
  const [tasks, setTasks] = useState<Task[]>();
  const [events, setEvents] = useState<CalendarEvent[]>();
  const wanted = useHashParam("share");
  const [choice, setChoice] = useState(wanted ?? "");
  useEffect(() => {
    if (wanted) setChoice(wanted);
  }, [wanted]);
  const [keepNotes, setKeepNotes] = useState(false);

  useEffect(() => {
    void api.tasks("open").then(setTasks, () => setTasks([]));
    void api.events().then(setEvents, () => setEvents([]));
  }, []);

  const options = useMemo(() => {
    const isShared = (kind: string, id: string) => shared.some((s) => s.kind === kind && s.item_id === id);
    const today = localDate();
    return [
      ...(tasks ?? []).filter((t) => !t.parent_id && !isShared("task", t.id)).map((t) => ({ value: `task:${t.id}`, label: `Task · ${t.title}` })),
      ...(events ?? [])
        .filter((e) => (e.repeat_until ?? e.end_date) >= today || e.repeat !== "none")
        .filter((e) => !isShared("event", e.id))
        .map((e) => ({ value: `event:${e.id}`, label: `Event · ${e.title} · ${e.start_date}` })),
    ];
  }, [tasks, events, shared]);

  const [kind, id] = choice.split(":");
  return (
    <Panel title="Share something">
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!id) return;
          void run(() => api.propose({ action: "share", kind: kind as SharedKind, item_id: id, omit: keepNotes ? [] : ["notes"] }), `Sent to ${partnerName} to accept.`).then(() => setChoice(""));
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-muted">
          Your task or event
          <select className={inputClass} value={choice} onChange={(e) => setChoice(e.target.value)} disabled={!tasks || !events}>
            <option value="">{tasks && events ? "Choose…" : "Loading…"}</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={keepNotes} onChange={(e) => setKeepNotes(e.target.checked)} />
          Include notes{kind === "event" ? " and location" : ""}
        </label>
        <p className="text-xs text-muted">It stays private until {partnerName} accepts. They see only the fields you include.</p>
        <div>
          <Button type="submit" variant="primary" disabled={busy || !id}>
            Propose sharing
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function FindTime({ myZone, partnerName, busy, run }: { myZone: string | null; partnerName: string; busy: boolean; run: Run }) {
  const today = localDate();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addDays(today, 7));
  const [minutes, setMinutes] = useState(60);
  const [title, setTitle] = useState("");
  const [slots, setSlots] = useState<Slot[]>();
  const [error, setError] = useState<string>();

  const find = async () => {
    setError(undefined);
    try {
      setSlots(await api.togetherSlots(from, to, minutes));
    } catch (e) {
      reportIfUnauthorized(e);
      setError(describe(e));
    }
  };

  return (
    <Panel title="Find a time">
      <form
        className="grid gap-2 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          void find();
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-muted">
          From
          <input className={inputClass} type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          To
          <input className={inputClass} type="date" value={to} min={from} max={addDays(from, 30)} onChange={(e) => setTo(e.target.value)} required />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Length
          <select className={inputClass} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
            {[30, 60, 90, 120, 180, 240].map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} min` : `${m / 60} h`}
              </option>
            ))}
          </select>
        </label>
        <div className="sm:col-span-3">
          <Button type="submit" disabled={busy}>
            Find free times
          </Button>
        </div>
      </form>
      {error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}
      {slots && (
        <div className="mt-3 flex flex-col gap-2">
          {slots.length === 0 ? (
            <p className="text-sm text-muted">No time you're both free (08:00–22:00 in each zone). Try other dates or a shorter length.</p>
          ) : (
            <>
              <label className="flex flex-col gap-1 text-xs text-muted">
                What's it for?
                <input className={inputClass} value={title} maxLength={200} placeholder="Dinner, call, walk…" onChange={(e) => setTitle(e.target.value)} />
              </label>
              <ul className="flex flex-col gap-2">
                {slots.map((s) => {
                  const event = eventFromSlot(s, myZone ?? "UTC", minutes, title.trim());
                  return (
                    <li key={s.start} className="flex flex-wrap items-center gap-2 rounded-md border border-line px-3 py-2 text-sm">
                      <span className="flex flex-1 flex-col">
                        {slotLabel(s).map((l) => (
                          <span key={l} className="font-mono text-xs">
                            {l}
                          </span>
                        ))}
                      </span>
                      <Button
                        disabled={busy || !title.trim() || !event}
                        onClick={() => event && void run(() => api.propose({ action: "create", kind: "event", item: event }), `Proposed to ${partnerName}.`)}
                      >
                        Propose
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
    </Panel>
  );
}
