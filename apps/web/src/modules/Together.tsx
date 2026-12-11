import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Controls, EditLayoutButton, LayoutPanel } from "../components/LayoutEditor";
import { ListenTogether } from "../components/ListenTogether";
import { MessageThread } from "../components/MessageThread";
import { Button, Empty, inputClass, Panel, StatusChip } from "../components/ui";
import { useHashParam } from "../hooks/useHashParam";
import { usePreferences } from "../hooks/usePreferences";
import { reportIfUnauthorized } from "../hooks/useSession";
import { useUnread } from "../hooks/useUnread";
import { api, ApiError, isNetworkError, type Busy, type Ledger, type Member, type JarItem, type JarStep, type Proposal, type Rhythm, type Share, type SharedItem, type Slot, type TogetherOverview } from "../lib/api";
import { DEFAULT_CURRENCY, formatMoney, parseMoney, toDecimal, type BudgetData } from "../lib/budget";
import type { CalendarEvent } from "../lib/calendar";
import type { FileEntry } from "../lib/files";
import { trackTitle } from "../lib/music";
import { CHAT, isThread, threadOf, unreadFor } from "../lib/messages";
import { clientId } from "../lib/sync";
import { localDate, type Task } from "../lib/tasks";
import { COUNTER_FIELDS, MONEY_FIELDS, describeProposal, doneByLine, eventFromSlot, inbox, jarView, ours, slotLabel, togetherMessage, weekendOf, type SharedKind } from "../lib/together";
import { TOGETHER_WIDGETS, togetherLayoutOf, type Layout, type TogetherWidgetId } from "../lib/preferences";

// Together (D-052, D-059): what you share with your partner, proposals waiting
// for either of you, and free time you both have. Nothing is shared until its
// owner proposes it and the partner accepts. It leads with the next shared plan;
// the sections below follow each partner's own saved layout (D-054).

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

const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

/** The Together page (also reached from Home's Mine / Together switch). */
export function Together({ online }: { online: boolean }) {
  const prefs = usePreferences(online);
  const [editing, setEditing] = useState(false);
  const layout = togetherLayoutOf(prefs.prefs);
  const save = (f: (l: Required<Layout<TogetherWidgetId>>) => Layout<TogetherWidgetId>) => void prefs.update((p) => ({ together: f(togetherLayoutOf(p)) }));
  const [data, setData] = useState<TogetherOverview>();
  const [members, setMembers] = useState<Member[]>([]);
  const [ledger, setLedger] = useState<Ledger>();
  const [budget, setBudget] = useState<BudgetData>();
  const [jarItems, setJar] = useState<JarItem[]>();
  const [rhythm, setRhythmState] = useState<Rhythm>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [busy, setBusy] = useState(false);
  const wantedThread = useHashParam("thread");
  const unread = useUnread();

  const load = useCallback(async () => {
    try {
      const [o, m] = await Promise.all([api.together(), api.members()]);
      setData(o);
      setMembers(m);
      if (o.partner) {
        const [l, b, j, r] = await Promise.all([api.ledger(), api.budget().catch(() => undefined), api.jar().then((x) => x.items, () => undefined), api.rhythm().catch(() => undefined)]);
        setLedger(l);
        setBudget(b);
        setJar(j);
        setRhythmState(r);
      }
      setError(undefined);
    } catch (e) {
      reportIfUnauthorized(e);
      setError(describe(e));
    }
  }, []);

  useEffect(() => {
    if (online) void load();
  }, [online, load]);

  // A deep link to a conversation (#/together?thread=…) opens at the chat.
  const loaded = data !== undefined;
  useEffect(() => {
    if (loaded && wantedThread) jump("chat");
  }, [loaded, wantedThread]);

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
        <Empty title="Just you for now" action={<a className="text-link underline" href="#/settings">Invite your partner in Settings</a>}>
          Together shows what you choose to share with your partner, changes waiting for either of you, and times you're both free.
        </Empty>
      </Panel>
    );
  }

  const partnerName = name(data.partner);
  const { forMe, waiting, recent } = inbox(data);
  const myZone = data.zones.find((z) => z.user_id === data.me)?.timezone ?? null;
  const currency = budget?.currency ?? DEFAULT_CURRENCY;

  const thread = isThread(wantedThread) ? wantedThread : CHAT;
  const threadTitle = (() => {
    if (thread === CHAT) return `Chat with ${partnerName}`;
    const s = data.shared.find((x) => threadOf(x.kind, x.item_id) === thread);
    return `Comments · ${s && typeof s.item.title === "string" ? s.item.title : "shared item"}`;
  })();

  const sections: Record<TogetherWidgetId, ReactNode> = {
    approvals: (
      <div className="flex flex-col gap-[var(--gap-grid)]">
        <Panel title={`Waiting for you · ${forMe.length}`}>
          {forMe.length === 0 ? (
            <p className="text-sm text-muted">Nothing to answer. {partnerName}'s proposals show up here.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {forMe.map((p) => (
                <ProposalRow key={p.id} p={p} currency={currency} shared={data.shared} from={name(p.proposer_id)} busy={busy || !online} run={run} />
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
      </div>
    ),
    partner: <PartnerToday partnerName={partnerName} online={online} />,
    ours: <Ours shared={data.shared} partnerName={partnerName} />,
    rhythm: <OurRhythm online={online} />,
    jar: jarItems ? <DateJar items={jarItems} me={data.me} partnerName={partnerName} busy={busy || !online} run={run} /> : null,
    timeline: jarItems ? <Timeline items={jarItems} busy={busy || !online} run={run} /> : null,
    weekend: <Weekend shared={data.shared} jar={jarItems ?? []} rhythm={rhythm} />,
    shared: (
      <div className="flex flex-col gap-[var(--gap-grid)]">
        <Panel title={`Shared · ${data.shared.length}`}>
          {data.shared.length === 0 ? (
            <Empty title="Nothing shared yet">Share a task, event, or expense below. {partnerName} sees it once they accept.</Empty>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {data.shared.map((s) => (
                <SharedRow key={`${s.kind}:${s.item_id}`} s={s} me={data.me} partner={data.partner} partnerName={partnerName} currency={currency} owner={s.mine ? "You" : partnerName} busy={busy || !online} run={run} unread={unreadFor(unread, threadOf(s.kind, s.item_id))} />
              ))}
            </ul>
          )}
        </Panel>
        <ShareSomething budget={budget} shared={data.shared} partnerName={partnerName} busy={busy || !online} run={run} />
      </div>
    ),
    costs: ledger ? <SharedCosts ledger={ledger} me={data.me} partnerName={partnerName} currency={currency} busy={busy || !online} run={run} /> : null,
    free: (
      <div className="flex flex-col gap-[var(--gap-grid)]">
        <FindTime myZone={myZone} partnerName={partnerName} busy={busy || !online} run={run} />
        <Panel title="Your time zone">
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
    ),
  };
  const { widgets, wide } = layout;
  const today = localDate();
  const plans = data.shared
    .filter((x) => x.kind === "event" && typeof x.item.start_date === "string" && x.item.start_date >= today)
    .sort((a, b) => `${String(a.item.start_date)} ${String(a.item.start_time ?? "")}`.localeCompare(`${String(b.item.start_date)} ${String(b.item.start_time ?? "")}`));
  const next = plans[0];
  const chatUnread = unreadFor(unread, CHAT);

  return (
    <div className="grid gap-[var(--gap-grid)] lg:grid-cols-2">
      <div className="flex flex-wrap items-center justify-between gap-2 lg:col-span-2">
        <nav aria-label="Jump to" className="flex flex-wrap gap-1.5">
          <Button className="min-h-8 px-3 text-xs" onClick={() => jump("chat")}>
            Chat{chatUnread > 0 ? ` · ${chatUnread} new` : ""}
          </Button>
          {ledger && (
            <Button className="min-h-8 px-3 text-xs" onClick={() => jump("costs")}>
              Shared costs
            </Button>
          )}
          <Button className="min-h-8 px-3 text-xs" onClick={() => jump("listen")}>
            Listen together
          </Button>
        </nav>
        <EditLayoutButton editing={editing} disabled={!prefs.prefs} onToggle={() => setEditing((v) => !v)} />
      </div>
      {(error || done || prefs.error) && (
        <p role={error || prefs.error ? "alert" : "status"} className={`lg:col-span-2 rounded-sm border-2 px-3 py-2 text-sm ${error || prefs.error ? "border-bad text-bad" : "border-line text-ok"}`}>
          {error ?? prefs.error ?? done}
        </p>
      )}
      <Panel title="Next together" raised className="lg:col-span-2">
        {next ? (
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="hl text-xl font-extrabold tracking-[-0.02em]">{typeof next.item.title === "string" ? next.item.title : "Shared plan"}</span>
            <span className="font-mono text-sm">
              {String(next.item.start_date)}
              {next.item.start_time ? ` · ${String(next.item.start_time)}` : ""}
            </span>
            {plans.length > 1 && <span className="text-sm text-muted">then {plans.length - 1} more shared plan{plans.length > 2 ? "s" : ""}</span>}
          </div>
        ) : (
          <p className="text-sm text-muted">No shared plans coming up. Find a time you're both free, or share an event below.</p>
        )}
      </Panel>
      {editing && (
        <div className="lg:col-span-2">
          <LayoutPanel meta={TOGETHER_WIDGETS} layout={layout} save={save} reset={() => void prefs.update({ together: null })} />
        </div>
      )}
      {widgets.map((id) => {
        const span = wide.includes(id) ? "lg:col-span-2" : "";
        const body = sections[id];
        return (
          <div key={id} id={id === "costs" ? "costs" : undefined} className={span}>
            {editing ? (
              <Controls id={id} meta={TOGETHER_WIDGETS} layout={layout} save={save}>
                {body}
              </Controls>
            ) : (
              body
            )}
          </div>
        );
      })}
      <div id="chat" className="scroll-mt-4 lg:col-span-2">
        <MessageThread key={thread} thread={thread} title={threadTitle} me={data.me} partnerName={partnerName} online={online} />
      </div>
      <div id="listen" className="scroll-mt-4 lg:col-span-2">
        <ListenTogether shared={data.shared} partnerName={partnerName} online={online} onUnknownSong={load} />
      </div>
    </div>
  );
}

/** The partner's busy times today, without titles (D-052). */
function PartnerToday({ partnerName, online }: { partnerName: string; online: boolean }) {
  const [busy, setBusy] = useState<Busy[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!online) return;
    const today = localDate();
    api.partnerBusy(today, today).then(
      (b) => setBusy(b.busy),
      () => setFailed(true),
    );
  }, [online]);
  const now = Date.now();
  const left = busy?.filter((b) => b.end > now);
  const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return (
    <Panel title={`${partnerName} today`}>
      {failed ? (
        <p className="text-sm text-bad">Couldn't load {partnerName}'s day.</p>
      ) : !left ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : left.length === 0 ? (
        <p className="text-sm text-muted">{partnerName} is free for the rest of today.</p>
      ) : (
        <ul className="flex flex-col gap-1.5 font-mono text-sm">
          {left.map((b) => (
            <li key={`${b.start}-${b.end}`} className="flex items-center gap-2">
              <span aria-hidden className="size-2 rounded-full bg-warn" />
              {b.all_day ? "Busy all day" : `Busy ${time(b.start)} – ${time(b.end)}`}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

function ProposalRow({ p, currency, shared, from, busy, run }: { p: Proposal; currency: string; shared: SharedItem[]; from: string; busy: boolean; run: Run }) {
  const [countering, setCountering] = useState(false);
  const kind = p.kind as SharedKind;
  const fields = COUNTER_FIELDS[kind] ?? [];
  const base = { ...(shared.find((s) => s.kind === p.kind && s.item_id === p.item_id)?.item ?? {}), ...(p.payload.item ?? {}) };
  const shown = (f: string) => (typeof base[f] === "string" ? (base[f] as string) : typeof base[f] === "number" && MONEY_FIELDS.has(f) ? toDecimal(base[f] as number, currency) : "");
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f, shown(f)])));
  const [problem, setProblem] = useState<string>();
  const [note, setNote] = useState("");
  const canCounter = fields.length > 0 && (p.action === "create" || p.action === "update");

  return (
    <li className="rounded-lg border-2 border-edge p-3">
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
            const item: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(draft)) {
              if (v === shown(k)) continue;
              if (!MONEY_FIELDS.has(k)) item[k] = v;
              else if (parseMoney(v, currency) === undefined) return setProblem(`Enter ${k.replace(/_/g, " ")} as a number, like 12.50.`);
              else item[k] = Math.abs(parseMoney(v, currency) as number);
            }
            setProblem(undefined);
            void run(() => api.counterProposal(p.id, item, note), "Sent back with your change.");
          }}
        >
          {fields.map((f) => (
            <label key={f} className="flex flex-col gap-1 text-xs text-muted">
              <span className="first-letter:uppercase">{f.replace(/_/g, " ")}</span>
              <input
                className={inputClass}
                inputMode={MONEY_FIELDS.has(f) ? "decimal" : undefined}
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
          {problem && (
            <p role="alert" className="text-sm text-bad sm:col-span-2">
              {problem}
            </p>
          )}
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

/** A shared budget item in one line (D-053): only the fields its owner shared. */
function budgetLine(s: SharedItem, currency: string): { title: string; when: string } {
  const i = s.item;
  const money = (v: unknown) => (typeof v === "number" ? formatMoney(v, currency) : "");
  if (s.kind === "budget_transaction") {
    const split = typeof i.split === "number" && i.split > 0 ? ` · split ${money(i.split)}` : "";
    return { title: typeof i.payee === "string" && i.payee ? i.payee : "Expense", when: `${money(i.amount)} · ${String(i.date ?? "")}${split}` };
  }
  if (s.kind === "budget_category") {
    const of = typeof i.monthly_budget === "number" ? ` of ${money(i.monthly_budget)}` : "";
    const n = Array.isArray(i.transactions) ? ` · ${i.transactions.length} transactions` : "";
    return { title: String(i.name ?? "Category"), when: `${money(i.spent)}${of} in ${String(i.month ?? "")}${n}` };
  }
  const by = i.target_date ? ` by ${String(i.target_date)}` : "";
  return { title: String(i.name ?? "Goal"), when: `${money(i.saved)} of ${money(i.target)}${by}` };
}

const MARK: Partial<Record<string, string>> = { habit: "HAB", project: "PRJ", note: "NOTE", reminder: "REM", journal: "JRNL", inbox: "INBX" };

function SharedRow({
  s,
  me,
  partner,
  partnerName,
  currency,
  owner,
  busy,
  run,
  unread,
}: {
  s: SharedItem;
  me: string;
  partner: string | null;
  partnerName: string;
  currency: string;
  owner: string;
  busy: boolean;
  run: Run;
  unread: number;
}) {
  const item = s.item;
  const isBudget = s.kind.startsWith("budget_");
  const line = isBudget ? budgetLine(s, currency) : undefined;
  const title = line?.title ?? (typeof item.title === "string" ? item.title : typeof item.name === "string" ? item.name : typeof item.text === "string" ? item.text : typeof item.date === "string" ? `Journal ${item.date}` : "(untitled)");
  const done = item.status === "done";
  const joint = s.level === "together";
  const each = s.completion === "each";
  const iDid = (s.done_by ?? []).includes(me);
  const checked = each ? iDid : done;
  const when =
    line?.when ??
    (s.kind === "habit"
      ? `${Number(item.streak ?? 0)}-day streak${Array.isArray(item.checkins) ? ` · ${item.checkins.length} of the last 30 days` : ""}`
      : s.kind === "event"
      ? `${String(item.start_date ?? "")}${item.start_time ? ` ${String(item.start_time)}` : ""}${item.timezone ? ` (${String(item.timezone)})` : ""}`
      : item.due_date
        ? `Due ${String(item.due_date)}`
        : "");
  return (
    <li className="flex flex-wrap items-center gap-3 py-2 text-sm">
      {s.kind === "task" && joint ? (
        <input
          type="checkbox"
          className="size-5 accent-[var(--color-accent)]"
          aria-label={`${checked ? "Reopen" : "Check off"} ${each ? "your part of " : ""}${title}`}
          checked={checked}
          disabled={busy}
          onChange={() => void run(() => api.sharedTaskStatus(s.item_id, checked ? "todo" : "done"), checked ? "Reopened." : "Checked off.")}
        />
      ) : s.kind === "task" ? (
        <span aria-hidden className="font-mono text-xs text-muted">
          {done ? "DONE" : "TASK"}
        </span>
      ) : (
        <span aria-hidden className="font-mono text-xs text-muted">{isBudget ? "$" : (MARK[s.kind] ?? "EVT")}</span>
      )}
      <span className={`flex-1 ${done ? "text-muted line-through" : ""}`}>
        {title}
        {when && <span className="ml-2 font-mono text-xs text-muted">{when}</span>}
      </span>
      <span className="text-xs text-muted">{owner}</span>
      {s.kind === "task" && joint && each && (
        <span className="text-xs text-muted">{doneByLine(s.done_by ?? [], me, partnerName)}</span>
      )}
      {s.kind === "task" && joint && (
        <>
          <select
            aria-label={`Who does ${title}`}
            value={s.assignee_id ?? ""}
            disabled={busy}
            onChange={(e) =>
              void run(
                () => api.assign(s.kind, s.item_id, e.target.value || null),
                e.target.value === partner ? `Asked ${partnerName} to take it.` : "Updated who does it.",
              )
            }
            className="min-h-8 rounded-lg border-2 border-edge bg-panel px-2 text-xs"
          >
            <option value="">Unassigned</option>
            <option value={me}>Mine</option>
            {partner && <option value={partner}>{partnerName}</option>}
            <option value="both">Both</option>
          </select>
          {s.mine && <select
            aria-label={`How ${title} counts as done`}
            value={s.completion}
            disabled={busy}
            onChange={(e) =>
              void run(() => api.setVisibility(s.kind, s.item_id, { level: "together", completion: e.target.value as Share["completion"] }), "Updated how it counts as done.")
            }
            className="min-h-8 rounded-lg border-2 border-edge bg-panel px-2 text-xs"
          >
            <option value="single">Either of us finishes it</option>
            <option value="each">Each of us checks off</option>
          </select>}
        </>
      )}
      {s.comments && (
        <a className="text-sm text-link underline" href={`#/together?thread=${threadOf(s.kind, s.item_id)}`} aria-label={`Comments on ${title}${unread ? `, ${unread} unread` : ""}`}>
          Comments{unread > 0 && <span className="ml-1 rounded-sm bg-accent px-1.5 font-mono text-xs text-accent-ink">{unread}</span>}
        </a>
      )}
      {joint ? (
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => void run(() => api.propose({ action: "unshare", kind: s.kind, item_id: s.item_id }), "Proposed to stop sharing.")}
        >
          Stop sharing
        </Button>
      ) : (
        s.mine && (
          <Button variant="ghost" disabled={busy} onClick={() => void run(() => api.setVisibility(s.kind, s.item_id, { level: "private" }), "Made private.")}>
            Make private
          </Button>
        )
      )}
    </li>
  );
}

/** Shared expenses and who owes whom (D-053). Only the one owed records a payment, so it needs no approval. */
function SharedCosts({ ledger, me, partnerName, currency, busy, run }: { ledger: Ledger; me: string; partnerName: string; currency: string; busy: boolean; run: Run }) {
  const owed = ledger.balance;
  const summary = owed > 0 ? `${partnerName} owes you ${formatMoney(owed, currency)}` : owed < 0 ? `You owe ${partnerName} ${formatMoney(-owed, currency)}` : "You're even";
  return (
    <Panel title="Shared costs">
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-sm" role="status">
          {summary}
        </p>
        {owed > 0 && (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => void run(() => api.settle({ id: clientId(), amount: owed, date: localDate(), note: "" }), `Recorded ${partnerName}'s payment.`)}
          >
            {partnerName} paid me back
          </Button>
        )}
      </div>
      {ledger.splits.length === 0 && ledger.settlements.length === 0 ? (
        <p className="mt-2 text-sm text-muted">Add a partner's share to an expense in Budget and share it here; the balance adds up the shares and payments.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-1 text-sm">
          {ledger.splits.slice(0, 8).map((l) => (
            <li key={l.item_id} className="flex gap-2">
              <span className="flex-1">{l.paid_by === me ? "You paid" : `${partnerName} paid`} {formatMoney(l.amount, currency)}</span>
              <span className="font-mono text-xs text-muted">
                share {formatMoney(l.split, currency)} · {l.date}
              </span>
            </li>
          ))}
          {ledger.settlements.slice(0, 5).map((s) => (
            <li key={s.id} className="flex gap-2 text-muted">
              <span className="flex-1">{s.from_id === me ? "You paid back" : `${partnerName} paid back`} {formatMoney(s.amount, currency)}</span>
              <span className="font-mono text-xs">{s.date}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** What the share includes: notes (and location) left out unless included; a budget category as a summary unless its transactions are. */
const INCLUDE: Partial<Record<SharedKind, string>> = {
  event: "Include notes and location",
  budget_transaction: "Include the note",
  budget_category: "Include this month's transactions (date, amount, payee)",
};

function shareRequest(kind: SharedKind, id: string, include: boolean) {
  const omit: Record<SharedKind, string[]> = { task: ["notes"], event: ["notes", "location"], budget_transaction: ["note"], budget_category: [], budget_goal: [], file: [] };
  return { action: "share" as const, kind, item_id: id, omit: include ? [] : omit[kind], ...(kind === "budget_category" ? { detail: include ? ("full" as const) : ("summary" as const) } : {}) };
}

function ShareSomething({ budget, shared, partnerName, busy, run }: { budget?: BudgetData; shared: SharedItem[]; partnerName: string; busy: boolean; run: Run }) {
  const [tasks, setTasks] = useState<Task[]>();
  const [events, setEvents] = useState<CalendarEvent[]>();
  const [songs, setSongs] = useState<FileEntry[]>([]);
  const wanted = useHashParam("share");
  const [choice, setChoice] = useState(wanted ?? "");
  useEffect(() => {
    if (wanted) setChoice(wanted);
  }, [wanted]);
  const [keepNotes, setKeepNotes] = useState(false);

  useEffect(() => {
    void api.tasks("open").then(setTasks, () => setTasks([]));
    void api.events().then(setEvents, () => setEvents([]));
    void api.music().then((m) => setSongs(m.tracks), () => setSongs([]));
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
      ...(budget?.categories ?? []).filter((c) => c.kind === "expense" && !isShared("budget_category", c.id)).map((c) => ({ value: `budget_category:${c.id}`, label: `Budget · ${c.name}` })),
      ...songs.filter((f) => !isShared("file", f.id)).map((f) => ({ value: `file:${f.id}`, label: `Song · ${trackTitle(f.name)}` })),
      ...(budget?.goals ?? []).filter((g) => !isShared("budget_goal", g.id)).map((g) => ({ value: `budget_goal:${g.id}`, label: `Goal · ${g.name}` })),
      ...(budget?.transactions ?? [])
        .filter((t) => t.kind === "expense" && !isShared("budget_transaction", t.id))
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 30)
        .map((t) => ({ value: `budget_transaction:${t.id}`, label: `Expense · ${t.payee || "(no payee)"} · ${formatMoney(t.amount, budget?.currency ?? DEFAULT_CURRENCY)} · ${t.date}` })),
    ];
  }, [tasks, events, songs, budget, shared]);

  const [kind, id] = choice.split(":");
  return (
    <Panel title="Share something">
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!id) return;
          void run(() => api.propose(shareRequest(kind as SharedKind, id, keepNotes)), `Sent to ${partnerName} to accept.`).then(() => setChoice(""));
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-muted">
          Your task, event, song, or budget item
          <select className={inputClass} value={choice} onChange={(e) => setChoice(e.target.value)} disabled={!tasks || !events}>
            <option value="">{tasks && events ? "Choose…" : "Loading…"}</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {kind !== "budget_goal" && kind !== "file" && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={keepNotes} onChange={(e) => setKeepNotes(e.target.checked)} />
            {INCLUDE[kind as SharedKind] ?? "Include notes"}
          </label>
        )}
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

// Preferred windows, in each partner's own zone.
const WINDOWS = {
  any: { label: "Any time (08–22)" },
  morning: { label: "Mornings", after: "08:00", before: "12:00" },
  afternoon: { label: "Afternoons", after: "12:00", before: "17:00" },
  evening: { label: "Evenings", after: "17:00", before: "22:00" },
} as const;

function FindTime({ myZone, partnerName, busy, run }: { myZone: string | null; partnerName: string; busy: boolean; run: Run }) {
  const today = localDate();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addDays(today, 7));
  const [minutes, setMinutes] = useState(60);
  const [buffer, setBuffer] = useState(0);
  const [span, setSpan] = useState<keyof typeof WINDOWS>("any");
  const [avoidWork, setAvoidWork] = useState(false);
  const [title, setTitle] = useState("");
  const [slots, setSlots] = useState<Slot[]>();
  const [error, setError] = useState<string>();

  const find = async () => {
    setError(undefined);
    try {
      setSlots(await api.togetherSlots(from, to, minutes, { buffer, ...WINDOWS[span], avoidWork }));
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
        <label className="flex flex-col gap-1 text-xs text-muted">
          When
          <select className={inputClass} value={span} onChange={(e) => setSpan(e.target.value as keyof typeof WINDOWS)}>
            {Object.entries(WINDOWS).map(([k, w]) => (
              <option key={k} value={k}>
                {w.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Buffer
          <select className={inputClass} value={buffer} onChange={(e) => setBuffer(Number(e.target.value))}>
            {[0, 15, 30, 60].map((m) => (
              <option key={m} value={m}>
                {m ? `${m} min either side` : "None"}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 self-end text-xs text-muted">
          <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={avoidWork} onChange={(e) => setAvoidWork(e.target.checked)} />
          Outside work hours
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
            <p className="text-sm text-muted">No time you're both free in that window. Try other dates, a shorter length or less buffer.</p>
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
                    <li key={s.start} className="flex flex-wrap items-center gap-2 rounded-lg border-2 border-edge px-3 py-2 text-sm">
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

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Our Rhythm (D-063): recurring time together. Either partner edits it; it never books or blocks time. */
function OurRhythm({ online }: { online: boolean }) {
  const [r, setR] = useState<Rhythm>();
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<string>();
  useEffect(() => {
    if (!online) return;
    api.rhythm().then(setR, (e) => {
      reportIfUnauthorized(e);
      setError(describe(e));
    });
  }, [online]);
  const save = async (next: Rhythm, ok: string) => {
    setError(undefined);
    setSaved(undefined);
    try {
      setR(await api.setRhythm(next));
      setSaved(ok);
    } catch (e) {
      reportIfUnauthorized(e);
      setError(describe(e));
    }
  };
  if (!r) return error ? <Panel title="Our rhythm"><p role="alert" className="text-sm text-bad">{error}</p></Panel> : null;
  const edit = (i: number, patch: Partial<Rhythm["slots"][number]>) => setR({ ...r, slots: r.slots.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const nextWeek = addDays(localDate(), 7);
  return (
    <Panel title="Our rhythm">
      <p className="mb-2 text-xs text-muted">Time you both like to keep for each other. It shows on the calendar and never books anything.</p>
      <ul className="flex flex-col gap-2">
        {r.slots.map((s, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2">
            <select aria-label="Day" className={inputClass} value={s.day} onChange={(e) => edit(i, { day: Number(e.target.value) })}>
              {DAYS.map((d, n) => (
                <option key={d} value={n}>
                  {d}
                </option>
              ))}
            </select>
            <input aria-label="From" type="time" className={inputClass} value={s.start} onChange={(e) => edit(i, { start: e.target.value })} />
            <input aria-label="Until" type="time" className={inputClass} value={s.end} onChange={(e) => edit(i, { end: e.target.value })} />
            <input aria-label="What" className={`${inputClass} min-w-0 flex-1`} maxLength={60} placeholder="Date night" value={s.label} onChange={(e) => edit(i, { label: e.target.value })} />
            <Button aria-label={`Remove ${DAYS[s.day]} ${s.start}`} onClick={() => setR({ ...r, slots: r.slots.filter((_, j) => j !== i) })}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button disabled={r.slots.length >= 14} onClick={() => setR({ ...r, slots: [...r.slots, { day: 4, start: "19:00", end: "22:00", label: "" }] })}>
          + Add time
        </Button>
        <Button variant="primary" disabled={!online} onClick={() => void save(r, "Saved.")}>
          Save
        </Button>
        {r.paused_until ? (
          <Button disabled={!online} onClick={() => void save({ ...r, paused_until: null }, "Resumed.")}>
            Resume (paused through {r.paused_until})
          </Button>
        ) : (
          <Button disabled={!online || !r.slots.length} onClick={() => void save({ ...r, paused_until: nextWeek }, `Paused through ${nextWeek}.`)}>
            Pause for a week
          </Button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}
      {saved && <p role="status" className="mt-2 text-sm text-ok">{saved}</p>}
    </Panel>
  );
}

/** Ours (D-063, M4): what you hold jointly, each row opening its thread. */
function Ours({ shared, partnerName }: { shared: SharedItem[]; partnerName: string }) {
  const o = ours(shared, localDate());
  const title = (s: SharedItem) => String(s.item.title ?? s.item.name ?? "Untitled");
  const row = (s: SharedItem, meta: string) => (
    <li key={`${s.kind}:${s.item_id}`}>
      <a href={`#/together?thread=${s.kind}:${encodeURIComponent(s.item_id)}`} className="flex gap-2 rounded-sm px-1 py-1 text-sm hover:bg-sunken">
        <span className="min-w-0 flex-1 truncate">{title(s)}</span>
        {meta && <span className="font-mono text-xs text-muted">{meta}</span>}
      </a>
    </li>
  );
  const str = (s: SharedItem, k: string) => (typeof s.item[k] === "string" ? (s.item[k] as string) : "");
  const groups = [
    { name: "To do together", list: o.tasks.map((s) => row(s, str(s, "due_date") && `due ${str(s, "due_date")}`)) },
    { name: "This week", list: o.events.map((s) => row(s, `${str(s, "start_date").slice(5)} ${str(s, "start_time")}`.trim())) },
    { name: "Habits", list: o.habits.map((s) => row(s, "")) },
  ].filter((g) => g.list.length);
  return (
    <Panel title="Ours">
      {groups.length === 0 ? (
        <Empty title="Nothing joint yet">Make a task, event or habit Together and it shows here for you and {partnerName}.</Empty>
      ) : (
        groups.map((g) => (
          <section key={g.name} className="mb-2 last:mb-0">
            <p className="label">{g.name}</p>
            <ul>{g.list}</ul>
          </section>
        ))
      )}
    </Panel>
  );
}

/** Date Jar (D-063, M6): ideas, a random pick, and soft invitations only the invited partner answers. */
function DateJar({ items, me, partnerName, busy, run }: { items: JarItem[]; me: string; partnerName: string; busy: boolean; run: Run }) {
  const v = jarView(items, me);
  const [title, setTitle] = useState("");
  const [drawn, setDrawn] = useState<string>();
  const [inviting, setInviting] = useState<string>();
  const [date, setDate] = useState(addDays(localDate(), 1));
  const step = (i: JarItem, s: JarStep, ok: string) => run(() => api.jarStep(i.id, s), ok);
  const line = (i: JarItem, extra?: string) => (
    <span className="min-w-0 flex-1">
      {i.title}
      {extra && <span className="ml-1 font-mono text-xs text-muted">{extra}</span>}
    </span>
  );
  return (
    <Panel title="Date jar">
      {v.forMe.map((i) => (
        <div key={i.id} className="mb-2 flex flex-wrap items-center gap-2 rounded-sm bg-sunken p-2 text-sm">
          {line(i, `${partnerName} asks · ${i.date}`)}
          <Button variant="primary" disabled={busy} onClick={() => void step(i, { action: "yes" }, "You're in.")}>
            I'm in
          </Button>
          <Button disabled={busy} onClick={() => void step(i, { action: "later" }, "Not this time. It's back in the jar.")}>
            Not this time
          </Button>
        </div>
      ))}
      <form
        className="mb-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim()) void run(() => api.addToJar({ kind: "idea", title }), "In the jar.").then(() => setTitle(""));
        }}
      >
        <input aria-label="A date idea" className={`${inputClass} min-w-0 flex-1`} maxLength={120} placeholder="A date idea" value={title} onChange={(e) => setTitle(e.target.value)} />
        <Button type="submit" disabled={busy || !title.trim()}>
          Add
        </Button>
      </form>
      {v.jar.length > 0 && (
        <Button className="mb-2" disabled={busy} onClick={() => setDrawn(v.jar[Math.floor(Math.random() * v.jar.length)].id)}>
          Pull one out
        </Button>
      )}
      {v.jar.length === 0 && v.planned.length === 0 && v.asked.length === 0 && <p className="text-sm text-muted">The jar is empty. Add an idea either of you would enjoy.</p>}
      <ul className="flex flex-col gap-1">
        {v.planned.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-2 text-sm">
            {line(i, `you're both in · ${i.date}`)}
            <Button disabled={busy} onClick={() => void step(i, { action: "done" }, "On your timeline.")}>
              It happened
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => void step(i, { action: "reopen" }, "Back in the jar.")}>
              Put back
            </Button>
          </li>
        ))}
        {v.asked.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-2 text-sm">
            {line(i, `asked ${partnerName} · ${i.date}`)}
            <Button variant="ghost" disabled={busy} onClick={() => void step(i, { action: "reopen" }, "Invitation withdrawn.")}>
              Withdraw
            </Button>
          </li>
        ))}
        {v.jar.map((i) => (
          <li key={i.id} className={`flex flex-wrap items-center gap-2 rounded-sm text-sm ${drawn === i.id ? "bg-accent text-accent-ink p-1" : ""}`}>
            {line(i, i.status === "later" ? "not this time" : undefined)}
            {inviting === i.id ? (
              <>
                <input aria-label={`Day for ${i.title}`} type="date" className={inputClass} min={localDate()} value={date} onChange={(e) => setDate(e.target.value)} />
                <Button variant="primary" disabled={busy || !date} onClick={() => void step(i, { action: "invite", date }, `Asked ${partnerName}.`).then(() => setInviting(undefined))}>
                  Ask
                </Button>
              </>
            ) : (
              <Button disabled={busy} onClick={() => setInviting(i.id)}>
                Invite {partnerName}
              </Button>
            )}
            <Button variant="ghost" aria-label={`Remove ${i.title}`} disabled={busy} onClick={() => void run(() => api.removeFromJar(i.id), "Removed.")}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted">An invitation never books time. To hold it, add it to the calendar.</p>
    </Panel>
  );
}

/** Our Timeline (D-063, M6): dates that happened and memories, newest first. */
function Timeline({ items, busy, run }: { items: JarItem[]; busy: boolean; run: Run }) {
  const list = jarView(items, "").timeline;
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(localDate());
  return (
    <Panel title="Our timeline">
      <form
        className="mb-2 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim() && date) void run(() => api.addToJar({ kind: "memory", title, date }), "Added to your timeline.").then(() => setTitle(""));
        }}
      >
        <input aria-label="A memory" className={`${inputClass} min-w-0 flex-1`} maxLength={120} placeholder="A memory" value={title} onChange={(e) => setTitle(e.target.value)} />
        <input aria-label="When" type="date" className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} />
        <Button type="submit" disabled={busy || !title.trim() || !date}>
          Add
        </Button>
      </form>
      {list.length === 0 ? (
        <p className="text-sm text-muted">Nothing here yet. Dates from the jar land here once they happen.</p>
      ) : (
        <ol className="flex flex-col gap-1 border-l-2 border-edge pl-3">
          {list.map((i) => (
            <li key={i.id} className="flex items-baseline gap-2 text-sm">
              <span className="font-mono text-xs text-muted">{i.date}</span>
              <span className="min-w-0 flex-1">{i.title}</span>
              <Button variant="ghost" aria-label={`Remove ${i.title}`} disabled={busy} onClick={() => void run(() => api.removeFromJar(i.id), "Removed.")}>
                ×
              </Button>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

/** Our Weekend (D-063, M6): joint plans, accepted or open invitations, and rhythm on Saturday and Sunday. */
function Weekend({ shared, jar, rhythm }: { shared: SharedItem[]; jar: JarItem[]; rhythm?: Rhythm }) {
  const days = weekendOf(localDate());
  const paused = (d: string) => !!rhythm?.paused_until && d <= rhythm.paused_until;
  return (
    <Panel title="Our weekend">
      <div className="grid grid-cols-2 gap-3">
        {days.map((d) => {
          const dow = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
          const rows = [
            ...shared.filter((s) => s.kind === "event" && s.level === "together" && s.item.start_date === d).map((s) => `${String(s.item.start_time ?? "")} ${String(s.item.title ?? "")}`.trim()),
            ...(paused(d) ? [] : (rhythm?.slots ?? []).filter((s) => s.day === dow).map((s) => `${s.start} ${s.label || "Our rhythm"}`)),
            ...jar.filter((i) => i.date === d && (i.status === "yes" || i.status === "invited")).map((i) => `${i.title}${i.status === "invited" ? " (asked)" : ""}`),
          ];
          return (
            <section key={d} aria-label={longDayName(d)}>
              <p className="label">{longDayName(d)}</p>
              {rows.length ? (
                <ul className="text-sm">
                  {rows.map((r, n) => (
                    <li key={n}>{r}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">Open</p>
              )}
            </section>
          );
        })}
      </div>
    </Panel>
  );
}

const longDayName = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
