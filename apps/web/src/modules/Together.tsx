import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { Controls, EditLayoutButton, LayoutPanel } from "../components/LayoutEditor";
import { ListenTogether } from "../components/ListenTogether";
import { MessageThread } from "../components/MessageThread";
import { Icon, type IconName } from "../components/icons";
import { Button, Empty, Panel, StatusChip } from "../components/ui";
import { useHashParam } from "../hooks/useHashParam";
import { usePreferences, type PreferencesState } from "../hooks/usePreferences";
import { reportIfUnauthorized } from "../hooks/useSession";
import { useUnread } from "../hooks/useUnread";
import { api, type Ledger, type Member, type JarItem, type Rhythm, type TogetherOverview } from "../lib/api";
import { DEFAULT_CURRENCY, type BudgetData } from "../lib/budget";
import { CHAT, isThread, threadOf, unreadFor } from "../lib/messages";
import { moveWidget, TOGETHER_WIDGETS, togetherLayoutOf, type Layout, type TogetherWidgetId } from "../lib/preferences";
import { SECTIONS, describeProposal, inbox, navOf, sectionFromHash, type Section } from "../lib/together";
import { OverviewTop } from "./together/overview";
import { OwnerColours } from "./together/owners";

const Calendar = lazy(() => import("./Calendar").then((m) => ({ default: m.Calendar })));
import { DateJar, FindTime, OurRhythm, Ours, PartnerToday, ProposalRow, SharedCosts, SharedRow, ShareSomething, Timeline, Weekend, describe, deviceZone, type Run } from "./together/parts";
import { Activities } from "./together/activities";
import { Finances } from "./together/finances";
import { Datebook } from "./together/datebook";
import { Memories } from "./together/memories";

// Together (D-052, D-063, D-064): a sub-directory inside Directory. Each section
// has its own route (#/together/<section>); the data loads once here and every
// section reads it. Nothing is shared until its owner proposes it and the
// partner accepts. Desktop gets a secondary sidebar, the phone a bottom bar
// that replaces Directory's own (with Directory one tap away in More).

const ICON: Record<Section, IconName> = {
  overview: "home",
  calendar: "calendar",
  chat: "together",
  activities: "tasks",
  finances: "budget",
  datebook: "spark",
  memories: "journal",
  music: "music",
  settings: "settings",
};

/** The current section, following the hash (Back and Forward included). */
function useSection(): Section {
  const [s, setS] = useState(() => sectionFromHash(location.hash));
  useEffect(() => {
    const on = () => setS(sectionFromHash(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return s;
}

/** The Together page (also reached from Home's Mine / Together switch). */
export function Together({ online }: { online: boolean }) {
  const prefs = usePreferences(online);
  const [data, setData] = useState<TogetherOverview>();
  const [members, setMembers] = useState<Member[]>([]);
  const [ledger, setLedger] = useState<Ledger>();
  const [budget, setBudget] = useState<BudgetData>();
  const [jarItems, setJar] = useState<JarItem[]>();
  const [rhythm, setRhythmState] = useState<Rhythm>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [busy, setBusy] = useState(false);
  const section = useSection();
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

  const run: Run = async (fn, ok) => {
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

  // A message from one section doesn't follow you into the next.
  useEffect(() => {
    setDone(undefined);
    document.querySelector("main")?.scrollTo({ top: 0 });
  }, [section]);

  const nav = navOf(prefs.prefs?.together_nav?.widgets);
  const partner = data?.partner ? members.find((m) => m.id === data.partner)?.display_name : undefined;
  const decisions = data ? inbox(data).forMe.length : 0;
  const badge = (s: Section) => (s === "chat" ? (unread?.total ?? 0) : s === "overview" ? decisions : 0);

  let body: ReactNode;
  if (!online && !data) {
    body = <Empty title="You're offline">Shared items and proposals load when you're back online.</Empty>;
  } else if (!data) {
    body = error ? (
      <div className="flex flex-col items-start gap-2">
        <p role="alert" className="text-sm text-bad">{error}</p>
        <Button onClick={() => void load()}>Try again</Button>
      </div>
    ) : (
      <p className="text-sm text-muted">Loading…</p>
    );
  } else if (!data.partner) {
    body = (
      <Empty title="Just you for now" action={<a className="text-link underline" href="#/settings">Invite your partner in Settings</a>}>
        Together shows what you choose to share with your partner, changes waiting for either of you, and times you're both free.
      </Empty>
    );
  } else {
    body = <SectionBody section={section} data={data} members={members} ledger={ledger} budget={budget} jarItems={jarItems} rhythm={rhythm} online={online} busy={busy} run={run} load={load} prefs={prefs} nav={nav} />;
  }

  const title = SECTIONS.find((s) => s.id === section)!.label;
  return (
    <div className="lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-8">
      <SideNav nav={nav} section={section} badge={badge} />
      <div className="min-w-0">
        <header className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="display text-[26px] md:text-[30px]">
              <span className="mark">{title}</span>
              <span aria-hidden>.</span>
            </h1>
            {partner && <p className="mt-1 text-sm text-muted">Together with {partner}</p>}
          </div>
        </header>
        {(error || done || prefs.error) && data && (
          <p role={error || prefs.error ? "alert" : "status"} className={`mb-4 rounded-sm border-2 px-3 py-2 text-sm ${error || prefs.error ? "border-bad text-bad" : "border-line text-ok"}`}>
            {error ?? prefs.error ?? done}
          </p>
        )}
        {body}
      </div>
      <BottomNav nav={nav} section={section} badge={badge} />
    </div>
  );
}

function Badge({ n, label }: { n: number; label: string }) {
  if (n <= 0) return null;
  return (
    <span aria-label={`${n} ${label}`} className="ml-auto grid min-w-5 place-items-center rounded-full bg-pink px-1.5 font-mono text-[11px] leading-5 font-bold text-ink">
      {n > 99 ? "99+" : n}
    </span>
  );
}

const badgeLabel = (s: Section) => (s === "chat" ? "unread" : "waiting for you");

/** Desktop: a compact list of sections to the left of the content. */
function SideNav({ nav, section, badge }: { nav: Section[]; section: Section; badge: (s: Section) => number }) {
  return (
    <nav aria-label="Together" className="hidden lg:block">
      <ul className="sticky top-6 flex flex-col gap-0.5">
        {nav.map((id) => {
          const on = id === section;
          return (
            <li key={id}>
              <a
                href={`#/together${id === "overview" ? "" : `/${id}`}`}
                aria-current={on ? "page" : undefined}
                className={`flex min-h-9 items-center gap-2 rounded-sm px-2.5 text-sm font-semibold ${on ? "edge bg-accent text-accent-ink" : "text-ink hover:bg-sunken"}`}
              >
                <Icon name={ICON[id]} size={16} />
                {SECTIONS.find((s) => s.id === id)!.label}
                <Badge n={badge(id)} label={badgeLabel(id)} />
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Phone: the first four sections, then More (the rest, and the way back to Directory). */
function BottomNav({ nav, section, badge }: { nav: Section[]; section: Section; badge: (s: Section) => number }) {
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [section]);
  const main = nav.slice(0, 4);
  const rest = nav.slice(4);
  const restBadge = rest.reduce((n, s) => n + badge(s), 0);
  const href = (id: Section) => `#/together${id === "overview" ? "" : `/${id}`}`;
  const label = (id: Section) => SECTIONS.find((s) => s.id === id)!.label;
  return (
    <>
      {more && (
        <div className="fixed inset-0 z-30 lg:hidden" onKeyDown={(e) => e.key === "Escape" && setMore(false)}>
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-ink/40" onClick={() => setMore(false)} />
          <div role="dialog" aria-modal="true" aria-label="More Together sections" className="pb-safe absolute inset-x-0 bottom-0 rounded-t-xl border-t-2 border-edge bg-panel px-4 pt-4">
            <ul className="grid grid-cols-2 gap-2">
              {rest.map((id) => (
                <li key={id}>
                  <a href={href(id)} aria-current={id === section ? "page" : undefined} className="edge flex min-h-12 items-center gap-2 rounded-sm bg-panel px-3 text-sm font-semibold hover:bg-sunken aria-[current=page]:bg-accent aria-[current=page]:text-accent-ink">
                    <Icon name={ICON[id]} size={18} />
                    {label(id)}
                    <Badge n={badge(id)} label={badgeLabel(id)} />
                  </a>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex gap-2 border-t-2 border-line py-3">
              <a href="#/home" className="flex min-h-11 flex-1 items-center gap-2 rounded-sm px-3 text-sm font-semibold hover:bg-sunken">
                <Icon name="chevronLeft" size={18} />
                Back to Directory
              </a>
              <a href="#/modules" className="flex min-h-11 items-center gap-2 rounded-sm px-3 text-sm font-semibold hover:bg-sunken">
                <Icon name="modules" size={18} />
                All modules
              </a>
            </div>
          </div>
        </div>
      )}
      <nav aria-label="Together sections" className="pb-safe fixed inset-x-0 bottom-0 z-20 border-t-2 border-edge bg-canvas lg:hidden">
        <ul className="mx-auto flex max-w-md items-stretch px-1 pt-1.5 pb-1">
          {main.map((id) => (
            <li key={id} className="flex flex-1">
              <a href={href(id)} aria-current={id === section ? "page" : undefined} className="relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-sm border-2 border-transparent aria-[current=page]:border-edge aria-[current=page]:bg-accent aria-[current=page]:text-accent-ink">
                <Icon name={ICON[id]} size={20} />
                <span className="font-display text-[10px] font-extrabold tracking-[0.06em] uppercase">{label(id)}</span>
                {badge(id) > 0 && <span aria-label={`${badge(id)} ${badgeLabel(id)}`} className="absolute top-1 right-[calc(50%-1.25rem)] size-2.5 rounded-full bg-pink ring-2 ring-canvas" />}
              </a>
            </li>
          ))}
          <li className="flex flex-1">
            <button type="button" aria-expanded={more} aria-haspopup="dialog" onClick={() => setMore((v) => !v)} className={`relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-sm border-2 ${rest.includes(section) ? "border-edge bg-accent text-accent-ink" : "border-transparent"}`}>
              <Icon name="more" size={20} />
              <span className="font-display text-[10px] font-extrabold tracking-[0.06em] uppercase">More</span>
              {restBadge > 0 && <span aria-hidden className="absolute top-1 right-[calc(50%-1.25rem)] size-2.5 rounded-full bg-pink ring-2 ring-canvas" />}
            </button>
          </li>
        </ul>
      </nav>
    </>
  );
}

interface SectionProps {
  section: Section;
  data: TogetherOverview;
  members: Member[];
  ledger?: Ledger;
  budget?: BudgetData;
  jarItems?: JarItem[];
  rhythm?: Rhythm;
  online: boolean;
  busy: boolean;
  run: Run;
  load: () => Promise<void>;
  prefs: PreferencesState;
  nav: Section[];
}

function SectionBody(p: SectionProps) {
  const { data, members, online, run } = p;
  const busy = p.busy || !online;
  const name = (id: string | null | undefined) => members.find((m) => m.id === id)?.display_name ?? "Your partner";
  const partnerName = name(data.partner);
  const currency = p.budget?.currency ?? DEFAULT_CURRENCY;
  const myZone = data.zones.find((z) => z.user_id === data.me)?.timezone ?? null;

  switch (p.section) {
    case "overview":
      return <Overview {...p} partnerName={partnerName} name={name} currency={currency} myZone={myZone} />;
    case "calendar":
      return (
        <div className="flex flex-col gap-[var(--gap-grid)]">
          {/* The flagship calendar engine (D-047) with both schedules, owner colours and mutual free time (D-064). */}
          <Suspense fallback={<p className="text-sm text-muted">Loading the calendar…</p>}>
            <Calendar online={online} />
          </Suspense>
          <div className="grid gap-[var(--gap-grid)] lg:grid-cols-2">
            <FindTime myZone={myZone} partnerName={partnerName} busy={busy} run={run} />
            <OurRhythm online={online} />
          </div>
        </div>
      );
    case "chat":
      return <Chat data={data} partnerName={partnerName} online={online} />;
    case "activities":
      return <Activities data={data} partnerName={partnerName} currency={currency} busy={busy} run={run} />;
    case "finances":
      return p.ledger ? <Finances data={data} ledger={p.ledger} partnerName={partnerName} currency={currency} busy={busy} run={run} /> : <p className="text-sm text-muted">Loading…</p>;
    case "datebook":
      return p.jarItems ? <Datebook items={p.jarItems} shared={data.shared} rhythm={p.rhythm} me={data.me} partnerName={partnerName} busy={busy} run={run} /> : <p className="text-sm text-muted">Loading…</p>;
    case "memories":
      return p.jarItems ? <Memories items={p.jarItems} shared={data.shared} busy={busy} run={run} /> : <p className="text-sm text-muted">Loading…</p>;
    case "music":
      return (
        <div id="listen">
          <ListenTogether shared={data.shared} partnerName={partnerName} online={online} onUnknownSong={p.load} />
        </div>
      );
    case "settings":
      return <Settings {...p} partnerName={partnerName} currency={currency} myZone={myZone} />;
  }
}

function Chat({ data, partnerName, online }: { data: TogetherOverview; partnerName: string; online: boolean }) {
  const wanted = useHashParam("thread");
  const thread = isThread(wanted) ? wanted : CHAT;
  let title = `Chat with ${partnerName}`;
  if (thread !== CHAT) {
    const s = data.shared.find((x) => threadOf(x.kind, x.item_id) === thread);
    title = `Comments · ${s && typeof s.item.title === "string" ? s.item.title : "shared item"}`;
  }
  const unread = useUnread();
  const threads = [
    { id: CHAT, label: partnerName, sub: "Chat" },
    ...data.shared.filter((s) => s.comments).map((s) => ({ id: threadOf(s.kind, s.item_id), label: String(s.item.title ?? s.item.name ?? s.item.payee ?? "Shared item"), sub: `Comments · ${s.kind.replace("budget_", "")}` }))
      .sort((a, b) => unreadFor(unread, b.id) - unreadFor(unread, a.id)),
  ];
  return (
    <div className="grid gap-[var(--gap-grid)] lg:grid-cols-[16rem_minmax(0,1fr)]">
      <nav aria-label="Conversations" className="min-w-0">
        <ul className="flex gap-1.5 overflow-x-auto pb-1 lg:max-h-[calc(100dvh-15rem)] lg:flex-col lg:overflow-x-visible lg:overflow-y-auto">
          {threads.map((t) => {
            const n = unreadFor(unread, t.id);
            return (
              <li key={t.id} className="shrink-0">
                <a
                  href={`#/together/chat?thread=${t.id}`}
                  aria-current={t.id === thread ? "page" : undefined}
                  className={`flex max-w-64 items-center gap-2 rounded-lg border-2 px-3 py-2 text-sm ${t.id === thread ? "border-edge bg-panel shadow-[2px_2px_0_var(--block)]" : "border-transparent hover:border-line"}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{t.label}</span>
                    <span className="block truncate text-xs text-muted">{t.sub}</span>
                  </span>
                  {n > 0 && <span className="rounded-full bg-pink px-1.5 font-mono text-xs text-ink">{n}</span>}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      <MessageThread key={thread} thread={thread} title={title} me={data.me} partnerName={partnerName} online={online} full />
    </div>
  );
}

type More = { partnerName: string; currency: string; myZone: string | null };

/** The customizable dashboard (D-054); M3 of D-064 makes it calendar-first. */
function Overview(p: SectionProps & More & { name: (id: string | null | undefined) => string }) {
  const { data, prefs, partnerName, currency, run, name } = p;
  const busy = p.busy || !p.online;
  const [editing, setEditing] = useState(false);
  const layout = togetherLayoutOf(prefs.prefs);
  const save = (f: (l: Required<Layout<TogetherWidgetId>>) => Layout<TogetherWidgetId>) => void prefs.update((x) => ({ together: f(togetherLayoutOf(x)) }));
  const { forMe, waiting, recent } = inbox(data);
  const unread = useUnread();

  const sections: Record<TogetherWidgetId, ReactNode> = {
    approvals: (
      <div className="flex flex-col gap-[var(--gap-grid)]">
        <Panel title={`Waiting for you · ${forMe.length}`}>
          {forMe.length === 0 ? (
            <p className="text-sm text-muted">Nothing to answer. {partnerName}'s proposals show up here.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {forMe.map((x) => (
                <ProposalRow key={x.id} p={x} currency={currency} shared={data.shared} from={name(x.proposer_id)} busy={busy} run={run} />
              ))}
            </ul>
          )}
        </Panel>
        <Panel title={`Waiting for ${partnerName} · ${waiting.length}`}>
          {waiting.length === 0 ? (
            <p className="text-sm text-muted">Nothing waiting. Changes you make to shared items wait here until {partnerName} answers.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {waiting.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="flex-1">{describeProposal(x, data.shared)}</span>
                  <Button variant="ghost" disabled={busy} onClick={() => void run(() => api.decideProposal(x.id, "withdraw"), "Withdrawn.")}>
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
                {recent.map((x) => (
                  <li key={x.id} className="flex gap-2">
                    <span className="flex-1">{describeProposal(x, data.shared)}</span>
                    <span className="font-mono text-xs text-muted">{x.status}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Panel>
      </div>
    ),
    partner: <PartnerToday partnerName={partnerName} online={p.online} />,
    ours: <Ours shared={data.shared} partnerName={partnerName} />,
    rhythm: <OurRhythm online={p.online} />,
    jar: p.jarItems ? <DateJar items={p.jarItems} me={data.me} partnerName={partnerName} busy={busy} run={run} /> : null,
    timeline: p.jarItems ? <Timeline items={p.jarItems} busy={busy} run={run} /> : null,
    weekend: <Weekend shared={data.shared} jar={p.jarItems ?? []} rhythm={p.rhythm} />,
    shared: <SharedList {...p} unread={unread} />,
    costs: p.ledger ? <SharedCosts ledger={p.ledger} me={data.me} partnerName={partnerName} currency={currency} busy={busy} run={run} /> : null,
    free: <FindTime myZone={p.myZone} partnerName={partnerName} busy={busy} run={run} />,
  };
  return (
    <div className="flex flex-col gap-[var(--gap-grid)]">
      <OverviewTop data={data} partnerName={partnerName} myName={p.members.find((m) => m.id === data.me)?.display_name ?? "You"} ledger={p.ledger} rhythm={p.rhythm} currency={currency} online={p.online} busy={busy} run={run} name={name}>
        <EditLayoutButton editing={editing} disabled={!prefs.prefs} onToggle={() => setEditing((v) => !v)} />
      </OverviewTop>
      <div className="grid gap-[var(--gap-grid)] empty:hidden lg:grid-cols-2">
      {editing && (
        <div className="lg:col-span-2">
          <LayoutPanel meta={TOGETHER_WIDGETS} layout={layout} save={save} reset={() => void prefs.update({ together: null })} />
        </div>
      )}
      {layout.widgets.map((id) => {
        const span = layout.wide.includes(id) ? "lg:col-span-2" : "";
        const w = sections[id];
        return (
          <div key={id} className={span}>
            {editing ? (
              <Controls id={id} meta={TOGETHER_WIDGETS} layout={layout} save={save}>
                {w}
              </Controls>
            ) : (
              w
            )}
          </div>
        );
      })}
      </div>
    </div>
  );
}

/** Everything shared, with sharing controls and comments. */
function SharedList({ data, partnerName, currency, run, busy, online, unread }: SectionProps & More & { unread: ReturnType<typeof useUnread> }) {
  return (
    <Panel title={`Shared · ${data.shared.length}`}>
      {data.shared.length === 0 ? (
        <Empty title="Nothing shared yet">Share a task, event, or expense. {partnerName} sees it once they accept.</Empty>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {data.shared.map((s) => (
            <SharedRow key={`${s.kind}:${s.item_id}`} s={s} me={data.me} partner={data.partner} partnerName={partnerName} currency={currency} owner={s.mine ? "You" : partnerName} busy={busy || !online} run={run} unread={unreadFor(unread, threadOf(s.kind, s.item_id))} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Settings(p: SectionProps & More) {
  const { data, prefs, nav, partnerName, run, myZone } = p;
  const busy = p.busy || !p.online;
  const unread = useUnread();
  const hidden = SECTIONS.filter((s) => !nav.includes(s.id));
  const saveNav = (widgets: Section[]) => void prefs.update({ together_nav: { widgets } });
  return (
    <div className="grid items-start gap-[var(--gap-grid)] lg:grid-cols-2">
      <Panel title="Navigation">
        <p className="mb-3 text-sm text-muted">Order and hide Together's sections. Saved to your account; {partnerName} keeps their own. Hidden sections still open from links.</p>
        <ol className="flex flex-col gap-1">
          {nav.map((id, i) => {
            const label = SECTIONS.find((s) => s.id === id)!.label;
            return (
              <li key={id} className="flex items-center gap-1.5 text-sm">
                <Icon name={ICON[id]} size={16} />
                <span className="flex-1 font-semibold">{label}</span>
                <Button className="min-h-8 px-2.5 text-xs" aria-label={`Move ${label} up`} disabled={i === 0 || !prefs.prefs} onClick={() => saveNav(moveWidget(nav, id, -1))}>
                  <Icon name="arrowUp" size={14} />
                </Button>
                <Button className="min-h-8 px-2.5 text-xs" aria-label={`Move ${label} down`} disabled={i === nav.length - 1 || !prefs.prefs} onClick={() => saveNav(moveWidget(nav, id, 1))}>
                  <Icon name="arrowDown" size={14} />
                </Button>
                <Button className="min-h-8 px-2.5 text-xs" aria-label={`Hide ${label}`} disabled={id === "settings" || !prefs.prefs} onClick={() => saveNav(nav.filter((s) => s !== id))}>
                  Hide
                </Button>
              </li>
            );
          })}
        </ol>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {hidden.map((s) => (
            <Button key={s.id} className="min-h-8 px-2.5 text-xs" disabled={!prefs.prefs} onClick={() => saveNav([...nav.filter((x) => x !== "settings"), s.id, "settings"])}>
              <Icon name="plus" size={14} />
              {s.label}
            </Button>
          ))}
          <Button variant="ghost" className="min-h-8 px-2.5 text-xs" disabled={!prefs.prefs?.together_nav} onClick={() => void prefs.update({ together_nav: null })}>
            Reset order
          </Button>
        </div>
      </Panel>
      <div className="flex flex-col gap-[var(--gap-grid)]">
      <OwnerColours partnerName={partnerName} />
      <Panel title="Your time zone">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <StatusChip tone={myZone ? "ok" : "warn"} label="Home zone" value={myZone ?? "not set"} />
          {myZone !== deviceZone() && (
            <Button disabled={busy} onClick={() => void run(() => api.setHomeZone(deviceZone()), "Time zone saved.")}>
              Use {deviceZone()}
            </Button>
          )}
          <span className="text-muted">Free-time matching uses each partner's home zone (UTC until set).</span>
        </div>
      </Panel>
      </div>
      <div className="lg:col-span-2">
        <ShareSomething budget={p.budget} shared={data.shared} partnerName={partnerName} busy={busy} run={run} />
      </div>
      <div className="lg:col-span-2">
        <SharedList {...p} unread={unread} />
      </div>
    </div>
  );
}
