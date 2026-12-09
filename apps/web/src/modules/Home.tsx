import { useMemo, useState, type ReactNode } from "react";
import type { ModuleProps } from "../App";
import { CaptureBox } from "../components/CaptureBox";
import { Controls, EditLayoutButton, LayoutPanel } from "../components/LayoutEditor";
import { ModuleGrid } from "../components/ModuleGrid";
import { Button, Panel } from "../components/ui";
import { useEvents } from "../hooks/useEvents";
import { useInbox } from "../hooks/useInbox";
import { usePreferences } from "../hooks/usePreferences";
import { useReminders } from "../hooks/useReminders";
import { useTasks } from "../hooks/useTasks";
import { occurrences } from "../lib/calendar";
import { formatTime, longDay } from "../lib/format";
import { glance, glanceParts, type Glance } from "../lib/home";
import { WIDGETS, layoutOf, type Layout, type WidgetId } from "../lib/preferences";
import { upcoming } from "../lib/reminders";
import { localDate } from "../lib/tasks";
import { SuggestCard } from "./Suggest";
import { BudgetWidget, HabitsWidget, MusicWidget, NotesWidget, RemindersWidget, TodayWidget } from "./widgets";

// Home (D-060): a notebook spread. Left, the date as the headline, the
// suggestion as the call to action, and today's counts; right, the yellow
// cover holding the first widget of the layout. The rest of the layout sits
// on the warm band below. Edit layout (D-023, D-050, D-059) shows every
// widget in order with its controls.

const SW_TEXT: Record<ModuleProps["sw"]["kind"], string> = {
  ready: "App shell cached. Directory will open without a connection.",
  installing: "Caching the app shell for offline use…",
  update: "A newer version is cached and waiting.",
  disabled: "Service worker is off in the dev server. Use `npm run build` + `npm run dev:worker` to test offline.",
  unsupported: "This browser does not support service workers.",
  error: "Service worker failed to register.",
};

const small = "min-h-8 px-3 text-xs";
const wrap = "mx-auto max-w-[84rem] px-4 md:px-8";

export function Home(props: ModuleProps) {
  const { online } = props;
  const { prefs, error, update } = usePreferences(online);
  const [editing, setEditing] = useState(false);
  const now = new Date();
  // Underline the weekday when the locale puts it first ("Tuesday, December 8").
  const day = longDay(now);
  const name = now.toLocaleDateString([], { weekday: "long" });
  const [weekday, rest] = day.startsWith(name) ? [name, day.slice(name.length)] : ["", day];
  const mine = layoutOf(prefs);
  /** Apply `f` to the latest layout (not this render's), so quick edits all count. */
  const saveMine = (f: (current: Required<Layout>) => Layout) => void update((p) => ({ dashboard: f(layoutOf(p)) }));
  // The cover holds the first two widgets; the rest sit on the band.
  const cover = mine.widgets.slice(0, 2);
  const others = mine.widgets.slice(2);

  return (
    <div>
      {/* Phone order: date, the cover, the suggestion, counts. Wide: the cover is the right page. */}
      <div className={`${wrap} grid content-start gap-x-12 gap-y-7 pt-6 pb-10 md:pt-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:pb-14`}>
        <div className="min-w-0">
          <h2 className="display text-[44px] md:text-[64px] xl:text-[76px]">
            {weekday && <span className="mark">{weekday}</span>}
            {rest}
          </h2>
          <AtAGlance online={online} />
        </div>
        {!editing && (
          <div className="max-w-xl min-w-0 lg:col-start-1">
            <SuggestCard online={online} />
          </div>
        )}
        <div className="min-w-0 lg:col-start-1">
          <hr className="border-t-2 border-edge" />
          <Counts online={online} />
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <EditLayoutButton editing={editing} disabled={!prefs} onToggle={() => setEditing((v) => !v)} />
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-bad">
              {error}
            </p>
          )}
        </div>
        {!editing && (
          <div className="row-start-2 flex min-w-0 flex-col lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:pt-2">
            <Book>
              {cover.length > 0 ? (
                cover.map((id) => <Widget key={id} id={id} props={props} />)
              ) : (
                <p className="rounded-lg border-[2.5px] border-edge bg-panel p-5 text-[15px]">Your dashboard is empty. Use Edit layout to add widgets.</p>
              )}
            </Book>
          </div>
        )}
      </div>

      {editing ? (
        <div className={`${wrap} flex flex-col gap-[var(--gap-grid)] pb-40 lg:pb-20`}>
          <LayoutPanel meta={WIDGETS} layout={mine} save={saveMine} reset={() => void update({ dashboard: null })} />
          <div className="grid grid-flow-row-dense gap-[var(--gap-grid)] lg:grid-cols-2 xl:grid-cols-3">
            {mine.widgets.map((id) => (
              <div key={id} className={mine.wide.includes(id) ? "lg:col-span-2 xl:col-span-3" : undefined}>
                <Controls id={id} meta={WIDGETS} layout={mine} save={saveMine}>
                  <Widget id={id} props={props} />
                </Controls>
              </div>
            ))}
          </div>
        </div>
      ) : (
        others.length > 0 && (
          <section aria-label="More from today" className="border-t-2 border-edge bg-band">
            <div className={`${wrap} grid grid-flow-row-dense gap-[var(--gap-grid)] pt-8 pb-40 md:grid-cols-2 md:pt-10 lg:pb-20 xl:grid-cols-3`}>
              {others.map((id) => (
                <Widget key={id} id={id} props={props} className={mine.wide.includes(id) ? "md:col-span-2 xl:col-span-3" : undefined} />
              ))}
            </div>
          </section>
        )
      )}
    </div>
  );
}

/** The cover: yellow, a pink binding down the left, page edges down the right, on its block shadow. Holds the lead stickers. */
function Book({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex-1 pr-2.5">
      <span aria-hidden className="absolute inset-y-4 right-0 w-4 rounded-r-lg border-[2.5px] border-edge bg-panel" />
      <span aria-hidden className="absolute inset-y-2 right-[5px] w-4 rounded-r-lg border-[2.5px] border-edge bg-panel" />
      <div className="relative h-full rounded-2xl border-[2.5px] border-edge bg-accent py-5 pr-4 pl-9 shadow-[var(--hard)] md:py-7 md:pr-7 md:pl-14">
        <span aria-hidden className="absolute inset-y-0 left-0 w-5 rounded-l-[13px] border-r-[2.5px] border-edge bg-pink md:w-8" />
        <div className="land flex flex-col gap-5 [&>section]:shadow-[var(--hard-sm)]">{children}</div>
      </div>
    </div>
  );
}

/** Today's numbers, each a link to the page that holds them. */
function Counts({ online }: { online: boolean }) {
  const g = useGlance(online);
  const inbox = useInbox(online);
  const today = localDate();
  const stats: { n: number | undefined; label: string; href: string; bad?: boolean }[] = [
    { n: g?.events, label: "Events", href: `#/calendar?date=${today}` },
    { n: g?.dueToday, label: "Due today", href: "#/tasks" },
    { n: g?.overdue, label: "Overdue", href: "#/tasks", bad: !!g?.overdue },
    { n: inbox.items?.length, label: "In inbox", href: "#/inbox" },
  ];
  return (
    <ul className="mt-5 grid grid-cols-4 gap-3">
      {stats.map((s) => (
        <li key={s.label}>
          <a href={s.href} className="group block rounded-md">
            <span className={`display block text-[34px] md:text-[48px] ${s.bad ? "text-bad" : ""}`}>{s.n ?? "–"}</span>
            <span className="label mt-1.5 block text-muted group-hover:text-ink group-hover:underline">{s.label}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function useGlance(online: boolean): (Glance & { events: number }) | undefined {
  const { events } = useEvents(online);
  const { tasks } = useTasks(online);
  const { reminders } = useReminders(online);
  const today = localDate();
  const d = new Date();
  const now = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return useMemo(() => {
    if (!events || !tasks) return undefined;
    const occ = occurrences(events, today, today);
    const overdue = reminders ? upcoming(reminders, Date.now(), today).overdue.length : 0;
    return { ...glance(occ, tasks, overdue, today, now), events: occ.length };
  }, [events, tasks, reminders, today, now]);
}

function Widget({ id, props, className }: { id: WidgetId; props: ModuleProps; className?: string }): ReactNode {
  switch (id) {
    case "capture":
      return <CaptureWidget online={props.online} className={className} />;
    case "today":
      return <TodayWidget online={props.online} className={className} />;
    case "reminders":
      return <RemindersWidget online={props.online} className={className} />;
    case "habits":
      return <HabitsWidget online={props.online} className={className} />;
    case "notes":
      return <NotesWidget online={props.online} className={className} />;
    case "budget":
      return <BudgetWidget online={props.online} className={className} />;
    case "music":
      return <MusicWidget className={className} />;
    case "status":
      return <StatusWidget props={props} className={className} />;
    case "modules":
      return <ModulesWidget navigate={props.navigate} className={className} />;
  }
}

/** One line under the date: what is next today, and what needs attention. */
function AtAGlance({ online }: { online: boolean }) {
  const g = useGlance(online);
  if (!g) return null;
  return <p className="mt-4 max-w-xl text-[17px] leading-snug text-muted">{glanceParts(g).join(" · ")}</p>;
}

function CaptureWidget({ online, className }: { online: boolean; className?: string }) {
  const inbox = useInbox(online);
  return (
    <Panel
      title="capture"
      className={className}
      actions={
        inbox.items && inbox.items.length > 0 ? (
          <a href="#/inbox" className="font-mono text-[11px] text-link underline-offset-4 hover:underline">
            {inbox.items.length} in inbox →
          </a>
        ) : undefined
      }
    >
      <CaptureBox disabled={!inbox.items} onCapture={(t) => inbox.capture(t)} />
    </Panel>
  );
}

function StatusWidget({ props, className }: { props: ModuleProps; className?: string }) {
  const { health, online, sw } = props;
  const { report } = health;
  return (
    <Panel
      title="system status"
      className={className}
      actions={
        <Button onClick={health.refresh} disabled={health.loading || !online} className={small}>
          {health.loading ? "Checking" : "Recheck"}
        </Button>
      }
    >
      {report ? (
        <>
          <ul className="divide-y divide-line font-mono text-sm">
            {report.checks.map((c) => (
              <li key={c.name} className="flex items-center justify-between gap-4 py-2">
                <span className="text-muted">{c.name}</span>
                <span className={c.status === "ok" ? "text-ok" : "text-warn"}>
                  {c.status === "ok" ? "[ ok ]" : "[warn]"} {c.detail}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 font-mono text-[11px] text-muted">
            {report.service} v{report.version}
            {health.checkedAt && ` · checked ${formatTime(health.checkedAt)}`}
            {health.stale && " · last known (API unreachable)"}
          </p>
        </>
      ) : (
        <p className="font-mono text-sm text-muted">
          {health.loading ? "Contacting API…" : `API unreachable${health.error ? ` (${health.error})` : ""}.`}
        </p>
      )}
      <div className="mt-4 border-t border-line pt-3">
        <p className="label mb-1">offline</p>
        <p className="text-sm">{SW_TEXT[sw.kind]}</p>
        <p className="mt-2 text-sm text-muted">
          {online
            ? "Try it: install or load the app once, then go offline and reload."
            : "You are offline. Cached modules still work; changes stay on this device."}
        </p>
      </div>
    </Panel>
  );
}

function ModulesWidget({ navigate, className }: { navigate: ModuleProps["navigate"]; className?: string }) {
  return (
    <div className={className}>
      <h2 className="mb-3 text-base font-extrabold tracking-[-0.02em]">Modules</h2>
      <ModuleGrid navigate={navigate} exclude={["home", "modules"]} />
    </div>
  );
}
