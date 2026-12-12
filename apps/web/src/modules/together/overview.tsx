import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ownerLabel, ownerTone, shortDate, shortDay } from "../../components/planner/format";
import { Icon } from "../../components/icons";
import { Button } from "../../components/ui";
import { useBlocks } from "../../hooks/useBlocks";
import { useEvents } from "../../hooks/useEvents";
import { api, type Busy, type Ledger, type Rhythm, type SharedItem, type TogetherOverview } from "../../lib/api";
import { addDays } from "../../lib/calendar";
import { coupleItems, freeTogether } from "../../lib/couple";
import { ownerName, SWATCH_FILL, useOwners } from "../../lib/owners";
import { formatMoney } from "../../lib/budget";
import { buildItems, layoutDay, weekDates, type CalItem } from "../../lib/planner";
import { clockLabel, fromMinutes, wallClock } from "../../lib/time";
import { describeProposal, inbox } from "../../lib/together";
import { ProposalRow, deviceZone, type Run } from "./parts";

// The Overview (D-064): calendar-first. A week of both schedules with mutual
// free time shaded, the selected day underneath, and a rail with the next
// plan, decisions, joint tasks and the balance. Sized to fit one laptop
// viewport; extra widgets from the saved layout follow below.

const eventDate = (s: SharedItem) => (typeof s.item.start_date === "string" ? s.item.start_date : "");
const str = (s: SharedItem, k: string) => (typeof s.item[k] === "string" ? (s.item[k] as string) : "");

function useClock(zone: string) {
  const [now, setNow] = useState(() => wallClock(Date.now(), zone));
  useEffect(() => {
    const t = setInterval(() => setNow(wallClock(Date.now(), zone)), 60_000);
    return () => clearInterval(t);
  }, [zone]);
  return now;
}

/** Both schedules for the shown week (yours from this device's cache, so it works offline). */
function useWeek(online: boolean, days: string[], shared: SharedItem[], rhythm: Rhythm | undefined, zone: string) {
  const { events } = useEvents(online);
  const { blocks } = useBlocks(online);
  const from = days[0];
  const to = days[6];
  const [busy, setBusy] = useState<Busy[]>([]);
  useEffect(() => {
    if (!online) return;
    let live = true;
    api.partnerBusy(from, to).then(
      (b) => live && setBusy(b.busy),
      () => live && setBusy([]),
    );
    return () => {
      live = false;
    };
  }, [online, from, to]);
  return useMemo(() => {
    const mine = buildItems({ events: events ?? [], blocks: blocks ?? [], tasks: [], from, to, zone });
    return coupleItems(mine, shared, busy, rhythm, from, to, zone);
  }, [events, blocks, shared, busy, rhythm, from, to, zone]);
}

/** "free now · next Dentist at 8:30" for one person today. */
function statusLine(items: CalItem[], minutes: number, words: { busy: string }): string {
  const timed = items.filter((i) => i.start !== null && i.id !== "rhythm" && !i.skipped).sort((a, b) => a.start! - b.start!);
  const current = timed.find((i) => i.start! <= minutes && (i.end ?? i.start! + 30) > minutes);
  if (current) return `${current.busy ? words.busy : current.title} until ${clockLabel(current.end ?? current.start! + 30)}`;
  const next = timed.find((i) => i.start! > minutes);
  return next ? `Free now · next ${next.busy ? "busy" : next.title} at ${clockLabel(next.start!)}` : "Free for the rest of today";
}

export function OverviewTop({
  data,
  partnerName,
  myName,
  ledger,
  rhythm,
  currency,
  online,
  busy,
  run,
  name,
  children,
}: {
  children?: ReactNode;
  data: TogetherOverview;
  partnerName: string;
  myName: string;
  ledger?: Ledger;
  rhythm?: Rhythm;
  currency: string;
  online: boolean;
  busy: boolean;
  run: Run;
  name: (id: string | null | undefined) => string;
}) {
  const zone = useMemo(deviceZone, []);
  const [owners] = useOwners();
  const now = useClock(zone);
  const [anchor, setAnchor] = useState(now.date);
  const days = useMemo(() => weekDates(anchor), [anchor]);
  const [day, setDay] = useState(now.date);
  const [picked, setPicked] = useState<string>();
  const items = useWeek(online, days, data.shared, rhythm, zone);
  const shownDay = days.includes(day) ? day : days[0];
  const moveWeek = (n: number) => {
    const a = addDays(anchor, n * 7);
    setAnchor(a);
    setDay(weekDates(a).includes(now.date) ? now.date : weekDates(a)[0]);
    setPicked(undefined);
  };

  const todayItems = items.filter((i) => i.date === now.date);
  const meNow = statusLine(todayItems.filter((i) => i.who !== "partner"), now.minutes, { busy: "Busy" });
  const partnerNow = statusLine(todayItems.filter((i) => i.who === "partner" || i.who === "together"), now.minutes, { busy: "Busy" });

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
      <section aria-label="This week" className="card flex min-w-0 flex-col p-3 md:p-4">
        <div className="mb-2 grid gap-2 sm:grid-cols-2">
          <p className="flex min-w-0 items-center gap-2 text-sm">
            <span aria-hidden className={`size-3 shrink-0 rounded-full border-2 border-edge ${SWATCH_FILL[owners.colour.me]}`} />
            <span className="shrink-0 font-semibold whitespace-nowrap">{myName}</span>
            <span className="truncate text-muted">{meNow}</span>
          </p>
          <p className="flex min-w-0 items-center gap-2 text-sm">
            <span aria-hidden className={`size-3 shrink-0 rounded-full border-2 border-edge ${SWATCH_FILL[owners.colour.partner]}`} />
            <span className="shrink-0 font-semibold whitespace-nowrap">{ownerName(owners, "partner", partnerName)} today</span>
            <span className="truncate text-muted">{partnerNow}</span>
          </p>
        </div>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="label">
            {shortDate(days[0])} – {shortDate(days[6])}
          </h2>
          {children}
          <div className="ml-auto flex items-center gap-1">
            <Button className="min-h-8 px-2" aria-label="Previous week" onClick={() => moveWeek(-1)}>
              <Icon name="chevronLeft" size={16} />
            </Button>
            <Button className="min-h-8 px-2.5 text-xs" disabled={days.includes(now.date)} onClick={() => (setAnchor(now.date), setDay(now.date), setPicked(undefined))}>
              This week
            </Button>
            <Button className="min-h-8 px-2" aria-label="Next week" onClick={() => moveWeek(1)}>
              <Icon name="chevronRight" size={16} />
            </Button>
          </div>
        </div>
        <WeekGrid days={days} items={items} now={now} day={shownDay} picked={picked} onDay={setDay} onPick={(i) => (setDay(i.date), setPicked(i.key))} partnerName={partnerName} />
        <Legend partnerName={partnerName} />
        <DayPanel day={shownDay} items={items.filter((i) => i.date === shownDay)} picked={picked} onPick={setPicked} partnerName={partnerName} zone={zone} busy={busy} run={run} past={shownDay < now.date} />
      </section>
      <Rail data={data} partnerName={partnerName} ledger={ledger} currency={currency} busy={busy} run={run} name={name} today={now.date} />
    </div>
  );
}

const START = 7 * 60;
const END = 23 * 60;

/** Seven columns, time-positioned; tap a day to select it, a block to inspect it. */
function WeekGrid({ days, items, now, day, picked, onDay, onPick, partnerName }: { days: string[]; items: CalItem[]; now: { date: string; minutes: number }; day: string; picked?: string; onDay: (d: string) => void; onPick: (i: CalItem) => void; partnerName: string }) {
  const [owners] = useOwners();
  const timed = items.filter((i) => i.start !== null);
  const lo = Math.min(START, ...timed.map((i) => Math.floor(i.start! / 60) * 60));
  const hi = Math.max(END, ...timed.map((i) => Math.ceil((i.end ?? i.start! + 30) / 60) * 60));
  const span = hi - lo;
  const pct = (m: number) => `${((m - lo) / span) * 100}%`;
  const hours = Array.from({ length: span / 60 + 1 }, (_, n) => lo + n * 60).filter((m) => m % 180 === 0);
  return (
    <div className="flex min-w-0 flex-col">
      <div role="tablist" aria-label="Days" className="grid grid-cols-7 gap-1 pl-0 md:pl-9">
        {days.map((d) => {
          const list = items.filter((i) => i.date === d && i.id !== "rhythm");
          const whos = new Set(list.map((i) => (i.busy ? "busy" : (i.who ?? "me"))));
          return (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={d === day}
              aria-label={`${shortDay(d)} ${shortDate(d)}, ${list.length} item${list.length === 1 ? "" : "s"}`}
              onClick={() => onDay(d)}
              className={`flex min-h-11 flex-col items-center justify-center rounded-sm border-2 text-xs ${d === day ? "border-edge bg-accent text-accent-ink" : "border-transparent hover:bg-sunken"}`}
            >
              <span className="font-display text-[10px] font-extrabold tracking-[0.06em] uppercase">{shortDay(d)}</span>
              <span className={`font-mono text-sm font-bold ${d === now.date && d !== day ? "underline decoration-2 underline-offset-2" : ""}`}>{Number(d.slice(8))}</span>
              <span aria-hidden className="flex h-1.5 gap-0.5 md:hidden">
                {(["me", "partner", "together"] as const).filter((w) => whos.has(w)).map((w) => (
                  <span key={w} className={`size-1.5 rounded-full ring-1 ring-edge ${SWATCH_FILL[owners.colour[w]]}`} />
                ))}
              </span>
            </button>
          );
        })}
      </div>
      <div className="relative mt-1 hidden h-[clamp(12rem,30vh,22rem)] md:flex">
        <div aria-hidden className="relative w-9 shrink-0">
          {hours.map((m) => (
            <span key={m} className="absolute -translate-y-1/2 font-mono text-[10px] text-muted" style={{ top: pct(m) }}>
              {fromMinutes(m)}
            </span>
          ))}
        </div>
        <div className="grid flex-1 grid-cols-7 gap-1">
          {days.map((d) => {
            const list = items.filter((i) => i.date === d);
            const free = freeTogether(list, d);
            return (
              <div key={d} className={`relative overflow-hidden rounded-sm border border-line ${d === day ? "bg-sunken/60" : "bg-panel"}`}>
                {hours.map((m) => (
                  <span key={m} aria-hidden className="absolute inset-x-0 border-t border-dashed border-line" style={{ top: pct(m) }} />
                ))}
                {free.map(([a, b]) => (
                  <span key={a} aria-hidden title={`Both free ${fromMinutes(a)}–${fromMinutes(b)}`} className="free-wash absolute inset-x-0" style={{ top: pct(a), height: `${((b - a) / span) * 100}%` }} />
                ))}
                {layoutDay(list).map(({ item, col, cols }) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => onPick(item)}
                    aria-label={`${item.busy ? "Busy" : item.title}, ${ownerLabel(item, partnerName, owners)}, ${clockLabel(item.start)}–${clockLabel(item.end)}`}
                    className={`absolute overflow-hidden rounded-[3px] px-0.5 text-left text-[10px] leading-tight font-semibold ${ownerTone(item, owners)} ${item.key === picked ? "outline-2 outline-offset-1 outline-ink" : ""}`}
                    style={{ top: pct(item.start), height: `max(${((item.end - item.start) / span) * 100}%, 0.9rem)`, left: `${(col / cols) * 100}%`, width: `${100 / cols}%` }}
                  >
                    <span className="block truncate">{item.busy ? "Busy" : item.title}</span>
                  </button>
                ))}
                {d === now.date && now.minutes >= lo && now.minutes <= hi && <span aria-hidden className="absolute inset-x-0 border-t-2 border-bad" style={{ top: pct(now.minutes) }} />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Legend({ partnerName }: { partnerName: string }) {
  const [owners] = useOwners();
  const keys = [
    ...(["me", "partner", "together"] as const).map((w) => [`${SWATCH_FILL[owners.colour[w]]} border-2 border-edge`, ownerName(owners, w, partnerName)]),
    ["hatch border-2 border-edge/60", "Busy (private)"],
    ["free-wash", "Both free"],
  ];
  return (
    <ul aria-label="Legend" className="mt-2 hidden flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted md:flex">
      {keys.map(([c, l]) => (
        <li key={l} className="flex items-center gap-1">
          <span aria-hidden className={`inline-block size-3 rounded-[3px] ${c}`} />
          {l}
        </li>
      ))}
    </ul>
  );
}

const href = (i: CalItem) => (i.who === "partner" || i.id === "rhythm" || i.busy ? `#/together/calendar?date=${i.date}&view=day` : `#/calendar?date=${i.date}&view=day`);

/** The selected day: what's on, the picked item, and free time you can propose. */
function DayPanel({ day, items, picked, onPick, partnerName, zone, busy, run, past }: { day: string; items: CalItem[]; picked?: string; onPick: (k?: string) => void; partnerName: string; zone: string; busy: boolean; run: Run; past: boolean }) {
  const [owners] = useOwners();
  const list = items.filter((i) => i.kind !== "reminder").sort((a, b) => (a.start ?? -1) - (b.start ?? -1));
  const free = freeTogether(items, day);
  const pick = list.find((i) => i.key === picked);
  const propose = (a: number, b: number) =>
    run(
      () => api.propose({ action: "create", kind: "event", item: { title: "Time together", start_date: day, end_date: day, start_time: fromMinutes(a), end_time: fromMinutes(Math.min(b, a + 120)), timezone: zone } }),
      `Proposed to ${partnerName}.`,
    );
  return (
    <div className="mt-3 grid min-h-0 gap-3 border-t-2 border-line pt-3 md:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
      <div className="min-w-0">
        <p className="label mb-1">
          {shortDay(day)} {shortDate(day)}
        </p>
        {list.length === 0 ? (
          <p className="text-sm text-muted">Nothing on either calendar.</p>
        ) : (
          <ul className="flex max-h-28 flex-col overflow-y-auto pr-1 md:max-h-24">
            {list.map((i) => (
              <li key={i.key}>
                <button type="button" aria-expanded={i.key === picked} onClick={() => onPick(i.key === picked ? undefined : i.key)} className="flex w-full items-center gap-2 rounded-sm px-1 py-0.5 text-left text-sm hover:bg-sunken">
                  <span className="w-16 shrink-0 font-mono text-xs whitespace-nowrap text-muted">{i.start === null ? "all day" : clockLabel(i.start)}</span>
                  <span aria-hidden className={`size-2.5 shrink-0 rounded-[2px] ${ownerTone(i, owners)}`} />
                  <span className="min-w-0 flex-1 truncate">{i.busy ? "Busy" : i.title}</span>
                  <span className="shrink-0 text-xs text-muted">{ownerLabel(i, partnerName, owners)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {pick && (
          <div role="region" aria-label="Selected item" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm border-2 border-edge bg-panel px-2 py-1.5 text-sm">
            <span className="font-semibold">{pick.busy ? `${partnerName} is busy` : pick.title}</span>
            <span className="font-mono text-xs">{pick.start === null ? "All day" : `${clockLabel(pick.start)}–${clockLabel(pick.end ?? pick.start)}`}</span>
            <span className="text-xs text-muted">{ownerLabel(pick, partnerName, owners)}</span>
            <span className="ml-auto flex gap-3 text-xs">
              {pick.who !== undefined && pick.id && pick.id !== "rhythm" && (
                <a className="text-link underline" href={`#/together/chat?thread=event:${encodeURIComponent(pick.id)}`}>
                  Comments
                </a>
              )}
              <a className="text-link underline" href={href(pick)}>
                Open in calendar
              </a>
            </span>
          </div>
        )}
      </div>
      <div className="min-w-0">
        <p className="label mb-1">Both free</p>
        {past ? (
          <p className="text-sm text-muted">This day has passed.</p>
        ) : free.length === 0 ? (
          <p className="text-sm text-muted">No shared free time between 8:00 and 22:00.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {free.slice(0, 3).map(([a, b]) => (
              <li key={a} className="flex items-center gap-2 text-sm">
                <span className="free-wash flex-1 rounded-sm px-1.5 py-0.5 font-mono text-xs">
                  {clockLabel(a)}–{clockLabel(b)}
                </span>
                <Button className="min-h-8 px-2.5 text-xs" disabled={busy} aria-label={`Propose time together at ${clockLabel(a)}`} onClick={() => void propose(a, b)}>
                  Propose
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Next plan, decisions, joint tasks and the balance. */
function Rail({ data, partnerName, ledger, currency, busy, run, name, today }: { data: TogetherOverview; partnerName: string; ledger?: Ledger; currency: string; busy: boolean; run: Run; name: (id: string | null | undefined) => string; today: string }) {
  const { forMe, waiting } = inbox(data);
  const plans = data.shared
    .filter((s) => s.kind === "event" && s.level === "together" && eventDate(s) >= today)
    .sort((a, b) => `${eventDate(a)} ${str(a, "start_time")}`.localeCompare(`${eventDate(b)} ${str(b, "start_time")}`));
  const next = plans[0];
  const tasks = data.shared.filter((s) => s.kind === "task" && s.level === "together" && str(s, "status") !== "cancelled");
  const each = (s: SharedItem) => s.completion === "each";
  const isDone = (s: SharedItem) => (each(s) ? (s.done_by ?? []).includes(data.me) : str(s, "status") === "done");
  const doneCount = tasks.filter(isDone).length;
  const open = tasks.filter((s) => !isDone(s)).sort((a, b) => (str(a, "due_date") || "9").localeCompare(str(b, "due_date") || "9"));
  const owed = ledger?.balance ?? 0;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <section aria-label="Next together" className="card raised p-3">
        <p className="label">Next together</p>
        {next ? (
          <>
            <p className="mt-1 font-display text-lg leading-tight font-extrabold tracking-[-0.02em]">{str(next, "title") || "Shared plan"}</p>
            <p className="font-mono text-xs">
              {shortDay(eventDate(next))} {shortDate(eventDate(next))}
              {str(next, "start_time") && ` · ${str(next, "start_time")}`}
              {plans.length > 1 && <span className="text-muted"> · then {plans.length - 1} more</span>}
            </p>
          </>
        ) : (
          <p className="mt-1 text-sm text-muted">No joint plans yet. Propose a free slot from the week.</p>
        )}
      </section>
      <section aria-label="Decisions" className="card p-3">
        <p className="label">
          Waiting for you · {forMe.length}
        </p>
        {forMe.length === 0 ? (
          <p className="mt-1 text-sm text-muted">Nothing to answer.</p>
        ) : (
          <ul className="mt-2 flex max-h-56 flex-col gap-2 overflow-y-auto">
            {forMe.map((x) => (
              <ProposalRow key={x.id} p={x} currency={currency} shared={data.shared} from={name(x.proposer_id)} busy={busy} run={run} />
            ))}
          </ul>
        )}
        {waiting.length > 0 && (
          <details className="mt-2 text-xs text-muted">
            <summary className="cursor-pointer">Waiting for {partnerName} · {waiting.length}</summary>
            <ul className="mt-1 flex flex-col gap-1">
              {waiting.map((x) => (
                <li key={x.id} className="flex items-center gap-2">
                  <span className="flex-1 text-ink">{describeProposal(x, data.shared)}</span>
                  <Button variant="ghost" className="min-h-8 px-2 text-xs" disabled={busy} onClick={() => void run(() => api.decideProposal(x.id, "withdraw"), "Withdrawn.")}>
                    Withdraw
                  </Button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
      <section aria-label="Together tasks" className="card p-3">
        <div className="flex items-baseline justify-between gap-2">
          <p className="label">Together tasks</p>
          {tasks.length > 0 && (
            <span className="font-mono text-xs">
              {doneCount}/{tasks.length}
            </span>
          )}
        </div>
        {tasks.length === 0 ? (
          <p className="mt-1 text-sm text-muted">No joint tasks.</p>
        ) : (
          <>
            <div role="progressbar" aria-label="Together tasks done" aria-valuemin={0} aria-valuemax={tasks.length} aria-valuenow={doneCount} className="mt-1.5 h-2 overflow-hidden rounded-full border-2 border-edge bg-sunken">
              <div className="h-full bg-mint" style={{ width: `${(doneCount / tasks.length) * 100}%` }} />
            </div>
            <ul className="mt-2 flex flex-col">
              {open.slice(0, 3).map((s) => {
                const t = str(s, "title") || "Untitled";
                return (
                  <li key={s.item_id} className="flex items-center gap-2 py-0.5 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 accent-[var(--color-accent)]"
                      aria-label={`Check off ${each(s) ? "your part of " : ""}${t}`}
                      checked={false}
                      disabled={busy}
                      onChange={() => void run(() => api.sharedTaskStatus(s.item_id, "done"), "Checked off.")}
                    />
                    <span className="min-w-0 flex-1 truncate">{t}</span>
                    {str(s, "due_date") && <span className="font-mono text-[11px] text-muted">{shortDate(str(s, "due_date"))}</span>}
                  </li>
                );
              })}
            </ul>
            {open.length > 3 && (
              <a href="#/together/activities" className="text-xs text-link underline">
                {open.length - 3} more
              </a>
            )}
          </>
        )}
      </section>
      {ledger && (
        <a href="#/together/finances" className="card flex items-center gap-2 p-3 text-sm hover:bg-sunken">
          <span className="label">Balance</span>
          <span className="ml-auto font-semibold">{owed > 0 ? `${partnerName} owes you ${formatMoney(owed, currency)}` : owed < 0 ? `You owe ${partnerName} ${formatMoney(-owed, currency)}` : "You're even"}</span>
          <Icon name="chevronRight" size={16} />
        </a>
      )}
    </div>
  );
}
