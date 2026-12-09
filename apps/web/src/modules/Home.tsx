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
import { glance, glanceParts } from "../lib/home";
import { WIDGETS, layoutOf, type Layout, type WidgetId } from "../lib/preferences";
import { upcoming } from "../lib/reminders";
import { localDate } from "../lib/tasks";
import { SuggestCard } from "./Suggest";
import { BudgetWidget, HabitsWidget, MusicWidget, NotesWidget, RemindersWidget, TodayWidget } from "./widgets";

// Home (D-059): a compact date header, then today. Widgets stay customizable
// (D-023, D-050) behind Edit layout. On wide screens the first widget leads the
// bento (two columns, two rows) and the suggestion sits beside it.

const SW_TEXT: Record<ModuleProps["sw"]["kind"], string> = {
  ready: "App shell cached. Directory will open without a connection.",
  installing: "Caching the app shell for offline use…",
  update: "A newer version is cached and waiting.",
  disabled: "Service worker is off in the dev server. Use `npm run build` + `npm run dev:worker` to test offline.",
  unsupported: "This browser does not support service workers.",
  error: "Service worker failed to register.",
};

const small = "min-h-8 px-3 text-xs";
const tab = (on: boolean) => `press inline-flex min-h-8 items-center rounded-sm px-3.5 text-sm font-bold ${on ? "edge bg-accent text-accent-ink" : "border-2 border-transparent text-muted hover:text-ink"}`;

export function Home(props: ModuleProps) {
  const { online } = props;
  const { prefs, error, update } = usePreferences(online);
  const [editing, setEditing] = useState(false);
  const now = new Date();
  // Highlight the weekday when the locale puts it first ("Tuesday, December 8").
  const day = longDay(now);
  const name = now.toLocaleDateString([], { weekday: "long" });
  const [weekday, rest] = day.startsWith(name) ? [name, day.slice(name.length)] : ["", day];
  const mine = layoutOf(prefs);
  /** Apply `f` to the latest layout (not this render's), so quick edits all count. */
  const saveMine = (f: (current: Required<Layout>) => Layout) => void update((p) => ({ dashboard: f(layoutOf(p)) }));

  return (
    <div className="flex flex-col gap-[var(--gap-grid)]">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b-2 border-edge pb-3">
        <div className="min-w-0">
          <h2 className="text-[28px] leading-[1.1] font-extrabold tracking-[-0.035em] md:text-[34px]">
            {weekday && <span className="hl">{weekday}</span>}
            {rest}
          </h2>
          <AtAGlance online={online} />
        </div>
        <div className="flex items-center gap-2">
          <nav aria-label="Dashboard" className="flex gap-1">
            <a href="#/home" className={tab(true)} aria-current="page">
              Mine
            </a>
            <a href="#/together" className={tab(false)}>
              Together
            </a>
          </nav>
          <EditLayoutButton editing={editing} disabled={!prefs} onToggle={() => setEditing((v) => !v)} />
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}

      {editing && <LayoutPanel meta={WIDGETS} layout={mine} save={saveMine} reset={() => void update({ dashboard: null })} />}
      {mine.widgets.length === 0 ? (
        <>
          <SuggestCard online={online} />
          <p className="text-sm text-muted">Your dashboard is empty. Use Edit layout to add widgets.</p>
        </>
      ) : (
        <div className="grid grid-flow-row-dense gap-[var(--gap-grid)] lg:grid-cols-2 xl:grid-cols-3">
          {mine.widgets.map((id, i) => {
            const wide = mine.wide.includes(id);
            // The first widget leads: full width with two columns, two columns by two rows on desktop.
            const lead = i === 0 && !wide && !editing;
            const span = wide ? "lg:col-span-2 xl:col-span-3" : lead ? "raised lg:col-span-2 xl:row-span-2" : undefined;
            const body = <Widget id={id} props={props} className={editing ? undefined : span} />;
            // The suggestion follows the second widget, so on a phone today's list comes first.
            const suggest = !editing && i === Math.min(1, mine.widgets.length - 1) && <SuggestCard online={online} />;
            if (!editing)
              return (
                <div key={id} className="contents">
                  {body}
                  {suggest}
                </div>
              );
            return (
              <div key={id} className={span}>
                <Controls id={id} meta={WIDGETS} layout={mine} save={saveMine}>
                  {body}
                </Controls>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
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
  const { events } = useEvents(online);
  const { tasks } = useTasks(online);
  const { reminders } = useReminders(online);
  const today = localDate();
  const d = new Date();
  const now = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const parts = useMemo(() => {
    if (!events || !tasks) return undefined;
    const overdue = reminders ? upcoming(reminders, Date.now(), today).overdue.length : 0;
    return glanceParts(glance(occurrences(events, today, today), tasks, overdue, today, now));
  }, [events, tasks, reminders, today, now]);
  if (!parts) return null;
  return <p className="mt-1.5 text-[15px] text-muted">{parts.join(" · ")}</p>;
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
