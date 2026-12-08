import { useMemo, useState, type ReactNode } from "react";
import type { ModuleProps } from "../App";
import { CaptureBox } from "../components/CaptureBox";
import { ModuleGrid } from "../components/ModuleGrid";
import { Button, Panel } from "../components/ui";
import { useEvents } from "../hooks/useEvents";
import { useInbox } from "../hooks/useInbox";
import { usePreferences } from "../hooks/usePreferences";
import { useReminders } from "../hooks/useReminders";
import { useTasks } from "../hooks/useTasks";
import { occurrences } from "../lib/calendar";
import { formatTime, greeting, longDay } from "../lib/format";
import { glance, glanceParts } from "../lib/home";
import { TOGETHER_WIDGETS, WIDGETS, layoutOf, moveWidget, togetherLayoutOf, type Layout, type TogetherWidgetId, type WidgetId } from "../lib/preferences";
import { useHashParam } from "../hooks/useHashParam";
import { Together } from "./Together";
import { upcoming } from "../lib/reminders";
import { localDate } from "../lib/tasks";
import { SuggestCard } from "./Suggest";
import { BudgetWidget, HabitsWidget, MusicWidget, NotesWidget, RemindersWidget, TodayWidget } from "./widgets";

// Paper "Desktop · Home" and "Mobile · Home" (docs/DESIGN_HANDOFF.md). Widgets stay customizable (D-023):
// order, visibility, and size (D-050), with buttons rather than dragging.

const SW_TEXT: Record<ModuleProps["sw"]["kind"], string> = {
  ready: "App shell cached. Directory will open without a connection.",
  installing: "Caching the app shell for offline use…",
  update: "A newer version is cached and waiting.",
  disabled: "Service worker is off in the dev server. Use `npm run build` + `npm run dev:worker` to test offline.",
  unsupported: "This browser does not support service workers.",
  error: "Service worker failed to register.",
};

const small = "min-h-8 px-3 text-xs";

type Meta<W> = readonly { id: W; label: string; summary: string }[];

/** Move, resize, and hide controls above one widget while customizing. */
function Controls<W extends string>({ id, meta, layout, save, children }: { id: W; meta: Meta<W>; layout: Required<Layout<W>>; save: (f: (l: Required<Layout<W>>) => Layout<W>) => void; children: ReactNode }) {
  const label = meta.find((w) => w.id === id)!.label;
  const i = layout.widgets.indexOf(id);
  const isWide = layout.wide.includes(id);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <span className="label mr-auto">{label}</span>
        <Button className={small} aria-label={`Move ${label} up`} disabled={i === 0} onClick={() => save((l) => ({ ...l, widgets: moveWidget(l.widgets, id, -1) }))}>
          ↑
        </Button>
        <Button className={small} aria-label={`Move ${label} down`} disabled={i === layout.widgets.length - 1} onClick={() => save((l) => ({ ...l, widgets: moveWidget(l.widgets, id, 1) }))}>
          ↓
        </Button>
        <span className="hidden md:contents">
          <Button className={small} aria-label={`${label} full width`} aria-pressed={isWide} onClick={() => save((l) => ({ ...l, wide: isWide ? l.wide.filter((w) => w !== id) : [...l.wide, id] }))}>
            Full width
          </Button>
        </span>
        <Button className={small} aria-label={`Hide ${label}`} onClick={() => save((l) => ({ widgets: l.widgets.filter((w) => w !== id), wide: l.wide.filter((w) => w !== id) }))}>
          Hide
        </Button>
      </div>
      {children}
    </div>
  );
}

/** The "add" row and reset button for one dashboard. */
function LayoutPanel<W extends string>({ meta, layout, save, reset }: { meta: Meta<W>; layout: Required<Layout<W>>; save: (f: (l: Required<Layout<W>>) => Layout<W>) => void; reset: () => void }) {
  const hidden = meta.filter((w) => !layout.widgets.includes(w.id));
  return (
    <Panel title="dashboard layout">
      <p className="text-sm text-muted">Reorder, resize, or hide widgets below. Your layout is saved to your account and follows you to other devices; your partner keeps their own.</p>
      {hidden.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="label mr-1">add</span>
          {hidden.map((w) => (
            <Button key={w.id} className={small} title={w.summary} onClick={() => save((l) => ({ ...l, widgets: [...l.widgets, w.id] }))}>
              + {w.label}
            </Button>
          ))}
        </div>
      )}
      <Button className={`${small} mt-3`} onClick={reset}>
        Reset to default
      </Button>
    </Panel>
  );
}

export function Home(props: ModuleProps) {
  const { online, session } = props;
  const { prefs, error, update } = usePreferences(online);
  const [customizing, setCustomizing] = useState(false);
  const together = useHashParam("view") === "together";
  const now = new Date();
  const mine = layoutOf(prefs);
  const ours = togetherLayoutOf(prefs);
  /** Apply `f` to the latest layout (not this render's), so quick edits all count. */
  const saveMine = (f: (current: Required<Layout>) => Layout) => void update((p) => ({ dashboard: f(layoutOf(p)) }));
  const saveOurs = (f: (current: Required<Layout<TogetherWidgetId>>) => Layout<TogetherWidgetId>) => void update((p) => ({ together: f(togetherLayoutOf(p)) }));
  const tab = (on: boolean) => `press rounded-md px-4 py-1.5 text-sm font-bold ${on ? "edge bg-accent text-accent-ink" : "text-muted hover:text-ink"}`;

  return (
    <div className="flex flex-col gap-5">
      {/* Date eyebrow and a display greeting. */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="label">{longDay(now)}</p>
          <h2 className="mt-2 text-[34px] leading-[1.05] font-black tracking-[-0.03em] md:text-[48px] xl:text-[56px]">
            {greeting(now.getHours())}
            {session.status.kind === "signed-in" ? `, ${session.status.user.displayName.split(" ")[0]}` : ""}.
          </h2>
          <AtAGlance online={online} />
        </div>
        <Button className={small} disabled={!prefs} aria-pressed={customizing} onClick={() => setCustomizing((v) => !v)}>
          {customizing ? "Done" : "Customize"}
        </Button>
      </div>

      <nav aria-label="Dashboard" className="flex w-fit gap-1 rounded-lg border-2 border-[var(--edge)] bg-sunken p-1">
        <a href="#/home" className={tab(!together)} aria-current={together ? undefined : "page"}>
          Mine
        </a>
        <a href="#/home?view=together" className={tab(together)} aria-current={together ? "page" : undefined}>
          Together
        </a>
      </nav>

      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}

      {together ? (
        <>
          {customizing && <LayoutPanel meta={TOGETHER_WIDGETS} layout={ours} save={saveOurs} reset={() => void update({ together: null })} />}
          {ours.widgets.length === 0 ? (
            <p className="text-sm text-muted">Your Together dashboard is empty. Use Customize to add widgets.</p>
          ) : (
            <Together
              online={online}
              layout={ours}
              frame={
                customizing
                  ? (id, body) => (
                      <Controls id={id} meta={TOGETHER_WIDGETS} layout={ours} save={saveOurs}>
                        {body}
                      </Controls>
                    )
                  : undefined
              }
            />
          )}
        </>
      ) : (
        <>
          <SuggestCard online={online} />
          {customizing && <LayoutPanel meta={WIDGETS} layout={mine} save={saveMine} reset={() => void update({ dashboard: null })} />}
          {mine.widgets.length === 0 ? (
            <p className="text-sm text-muted">Your dashboard is empty. Use Customize to add widgets.</p>
          ) : (
            <div className="grid gap-[var(--gap-grid)] md:grid-cols-2 xl:grid-cols-3">
              {mine.widgets.map((id) => {
                const span = mine.wide.includes(id) ? "md:col-span-2 xl:col-span-3" : undefined;
                const body = <Widget id={id} props={props} className={customizing ? undefined : span} />;
                if (!customizing)
                  return (
                    <div key={id} className="contents">
                      {body}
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
        </>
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

/** One line under the greeting: what is next today, and what needs attention. */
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
  return <p className="mt-3 text-[15px] text-muted">{parts.join(" · ")}</p>;
}

function CaptureWidget({ online, className }: { online: boolean; className?: string }) {
  const inbox = useInbox(online);
  return (
    <Panel
      title="capture"
      className={className}
      actions={
        inbox.items && inbox.items.length > 0 ? (
          <a href="#/inbox" className="font-mono text-[11px] text-accent underline-offset-4 hover:underline">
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
      <p className="label mb-3">modules</p>
      <ModuleGrid navigate={navigate} exclude={["home", "modules"]} />
    </div>
  );
}
