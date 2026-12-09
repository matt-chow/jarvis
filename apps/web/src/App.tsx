import { Suspense, lazy, useEffect, useRef, useState, type ComponentType } from "react";
import { AuthScreen } from "./components/AuthScreen";
import { AuthorizeScreen, isAuthorizeRoute } from "./components/AuthorizeScreen";
import { JoinScreen } from "./components/JoinScreen";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Icon } from "./components/icons";
import { installGlobalErrorReporting } from "./hooks/reportError";
import { PlayerProvider } from "./components/Player";
import { QuickTask } from "./components/QuickTask";
import { ShortcutsDialog } from "./components/shell/ShortcutsDialog";
import { ProposedToast } from "./components/ProposedToast";
import { StatusIndicator } from "./components/shell/StatusIndicator";
import { StageTag } from "./components/ui";
import { useHealth, type HealthState } from "./hooks/useHealth";
import { useOnline } from "./hooks/useOnline";
import { useSession, type SessionApi } from "./hooks/useSession";
import { useSync } from "./hooks/useSync";
import { useUnread } from "./hooks/useUnread";
import { useServiceWorker, type SwState } from "./hooks/useServiceWorker";
import { inviteFromHash, isJoinRoute } from "./lib/household";
import { MODULES, SIDEBAR_GROUPS, TABS, canonicalHash, moduleFromHash, sidebarModules, type ModuleId } from "./lib/modules";
import { isTyping, matchShortcut } from "./lib/shortcuts";
import { Home } from "./modules/Home";

// Modules load on first use (each is its own chunk; the service worker
// precaches them all, so they still open offline). Home is the default route.
const Together = lazy(() => import("./modules/Together").then((m) => ({ default: m.Together })));
const Ask = lazy(() => import("./modules/Ask").then((m) => ({ default: m.Ask })));
const Files = lazy(() => import("./modules/Files").then((m) => ({ default: m.Files })));
const Inbox = lazy(() => import("./modules/Inbox").then((m) => ({ default: m.Inbox })));
const Journal = lazy(() => import("./modules/Journal").then((m) => ({ default: m.Journal })));
const Library = lazy(() => import("./modules/Library").then((m) => ({ default: m.Library })));
const Modules = lazy(() => import("./modules/Modules").then((m) => ({ default: m.Modules })));
const Budget = lazy(() => import("./modules/Budget").then((m) => ({ default: m.Budget })));
const Music = lazy(() => import("./modules/Music").then((m) => ({ default: m.Music })));
const Notes = lazy(() => import("./modules/Notes").then((m) => ({ default: m.Notes })));
const Calendar = lazy(() => import("./modules/Calendar").then((m) => ({ default: m.Calendar })));
const Habits = lazy(() => import("./modules/Habits").then((m) => ({ default: m.Habits })));
const Projects = lazy(() => import("./modules/Projects").then((m) => ({ default: m.Projects })));
const Search = lazy(() => import("./modules/Search").then((m) => ({ default: m.Search })));
const Settings = lazy(() => import("./modules/Settings").then((m) => ({ default: m.Settings })));
const Tasks = lazy(() => import("./modules/Tasks").then((m) => ({ default: m.Tasks })));
const Reminders = lazy(() => import("./modules/Reminders").then((m) => ({ default: m.Reminders })));

export interface ModuleProps {
  online: boolean;
  health: HealthState;
  sw: SwState;
  session: SessionApi;
  navigate: (id: ModuleId) => void;
}

const VIEWS: Record<ModuleId, ComponentType<ModuleProps>> = {
  home: Home,
  ask: Ask,
  search: Search,
  inbox: Inbox,
  tasks: Tasks,
  reminders: Reminders,
  projects: Projects,
  calendar: Calendar,
  habits: Habits,
  notes: Notes,
  journal: Journal,
  library: Library,
  together: Together,
  budget: Budget,
  music: Music,
  files: Files,
  settings: Settings,
  modules: Modules,
};

/** Unread partner messages (D-057); mounted only inside the signed-in shell. */
function UnreadBadge({ label }: { label?: boolean }) {
  const total = useUnread()?.total ?? 0;
  if (total === 0) return null;
  return label ? (
    <span aria-label={`${total} unread`} className="rounded-sm border border-ink bg-pink px-1.5 font-mono text-xs font-bold text-[#111111]">
      {total}
    </span>
  ) : (
    <span aria-label={`${total} unread`} className="absolute top-1.5 right-[calc(50%-20px)] size-2.5 rounded-full border border-ink bg-pink" />
  );
}

/** The current hash, with moved links rewritten in place (no extra history entry). */
function canonical(): string {
  const fixed = canonicalHash(location.hash);
  if (fixed !== location.hash) history.replaceState(null, "", fixed);
  return fixed;
}

function useHashModule(): [ModuleId, (id: ModuleId) => void] {
  const [id, setId] = useState(() => moduleFromHash(canonical()));
  useEffect(() => {
    const onHash = () => setId(moduleFromHash(canonical()));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return [id, (next) => (location.hash = `/${next}`)];
}


export function App() {
  const [active, navigate] = useHashModule();
  const online = useOnline();
  const health = useHealth(online);
  const sw = useServiceWorker();
  const session = useSession(online);
  const sync = useSync(online);
  const [help, setHelp] = useState(false);
  // `#/join?invite=…` (D-051): the partner join screen, before or instead of sign-in.
  // `#/authorize?…` (D-055): connect Claude or ChatGPT, after the passkey sign-in.
  const [authHash, setAuthHash] = useState(() => (isAuthorizeRoute(location.hash) ? location.hash : undefined));
  const [joinHash, setJoinHash] = useState(() => (isJoinRoute(location.hash) ? location.hash : undefined));
  useEffect(() => {
    const onHash = () => setJoinHash(isJoinRoute(location.hash) ? location.hash : undefined);
    const onAuth = () => setAuthHash(isAuthorizeRoute(location.hash) ? location.hash : undefined);
    window.addEventListener("hashchange", onAuth);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const main = useRef<HTMLElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => installGlobalErrorReporting(() => activeRef.current), []);
  const current = MODULES.find((m) => m.id === active)!;
  const View = VIEWS[active];
  useEffect(() => {
    document.title = active === "home" ? "Directory" : `${current.label} · Directory`;
  }, [active, current.label]);

  // Global shortcuts (lib/shortcuts.ts); never while typing in a field.
  useEffect(() => {
    let pending: string | null = null;
    let timer: number | undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return;
      const chord = e.metaKey || e.ctrlKey || e.altKey;
      if (isTyping(e.target) && !chord) return;
      if (isTyping(e.target) && e.altKey) return;
      const hit = matchShortcut(e, pending);
      pending = null;
      window.clearTimeout(timer);
      if (hit === "pending") {
        pending = "g";
        timer = window.setTimeout(() => (pending = null), 1200);
        return;
      }
      if (!hit) return;
      // Alt+N belongs to QuickTask's own listener.
      if (hit.id === "task") return;
      e.preventDefault();
      if (hit.id === "help") setHelp(true);
      else if (hit.id === "expense") location.hash = "/budget?add=expense";
      else if (hit.to) location.hash = `/${hit.to}`;
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.clearTimeout(timer);
    };
  }, []);

  const status = session.status;
  if (joinHash && status.kind !== "loading" && status.kind !== "unavailable") {
    const leave = () => {
      setJoinHash(undefined);
      location.hash = "/home";
    };
    return (
      <JoinScreen
        invite={inviteFromHash(joinHash)}
        signedInAs={status.kind === "signed-in" ? status.user.displayName : undefined}
        onJoined={(user) => {
          session.signedIn(user);
          leave();
        }}
        onLeave={leave}
      />
    );
  }
  if (status.kind === "loading") {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="cursor font-mono text-sm tracking-[0.25em] text-muted">DIRECTORY</p>
      </div>
    );
  }
  if (status.kind !== "signed-in") {
    return (
      <AuthScreen
        setupRequired={status.kind === "signed-out" && status.setupRequired}
        unavailable={status.kind === "unavailable" ? status.message : undefined}
        onSignedIn={session.signedIn}
        onRetry={() => void session.refresh()}
      />
    );
  }

  if (authHash) {
    return (
      <AuthorizeScreen
        hash={authHash}
        userName={status.user.displayName}
        onLeave={() => {
          setAuthHash(undefined);
          location.hash = "/home";
        }}
      />
    );
  }

  const user = status.user;

  return (
    <PlayerProvider>
      {/* Keyboard users can jump past the navigation (a link would change the hash route). */}
      <button
        type="button"
        onClick={() => main.current?.focus()}
        className="sr-only z-50 rounded-sm bg-ink px-4 py-2 text-sm text-canvas focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </button>
      <div className="flex h-full">
        {/* Sidebar (tablet and desktop). */}
        {/* The notebook index: a pink binding down the spine, ruled entries, the current page highlighted. */}
        <aside className="relative hidden w-60 shrink-0 flex-col border-r-2 border-edge bg-panel pl-2.5 md:flex">
          <span aria-hidden className="absolute inset-y-0 left-0 w-2.5 border-r-2 border-edge bg-pink" />
          <a href="#/home" className="flex items-center gap-2.5 border-b-2 border-edge px-5 pt-6 pb-4">
            <span aria-hidden className="edge size-5 rounded-sm bg-accent" />
            <span className="text-[17px] font-extrabold tracking-[-0.03em]">Directory</span>
          </a>
          <nav aria-label="Modules" className="flex flex-1 flex-col overflow-y-auto pb-4">
            {SIDEBAR_GROUPS.map(({ group, label }) => (
              <div key={group} className={label ? "mt-4" : undefined}>
                {label && <p className="label px-5 pb-1">{label}</p>}
                <ul className="flex flex-col border-t border-line">
                  {sidebarModules(group).map((m) => {
                    const isActive = m.id === active;
                    return (
                      <li key={m.id}>
                        <a
                          href={`#/${m.id}`}
                          aria-current={isActive ? "page" : undefined}
                          className={`flex min-h-9 items-center gap-3 border-b border-line px-5 text-[15px] transition-colors ${
                            isActive ? "bg-accent font-bold text-accent-ink" : "text-ink/80 hover:bg-sunken hover:text-ink"
                          }`}
                        >
                          <Icon name={m.icon} />
                          <span className="flex-1">{m.label}</span>
                          {m.id === "together" && <UnreadBadge label />}
                          {m.stage === "planned" && <StageTag stage={m.stage} />}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
          <button
            type="button"
            onClick={() => setHelp(true)}
            aria-keyshortcuts="Shift+?"
            className="flex min-h-9 items-center gap-3 border-t border-line px-5 text-sm text-muted transition-colors hover:bg-sunken hover:text-ink"
          >
            <Icon name="keyboard" />
            <span className="flex-1 text-left">Shortcuts</span>
            <kbd className="font-mono text-xs">?</kbd>
          </button>
          {/* Account footer: opens Settings. */}
          <a
            href="#/settings"
            aria-current={active === "settings" ? "page" : undefined}
            className={`flex items-center gap-3 border-t-2 border-edge px-5 py-3 transition-colors hover:bg-sunken ${active === "settings" ? "bg-accent text-accent-ink" : ""}`}
          >
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-sm border-2 border-ink bg-mint text-sm font-extrabold text-[#111111]">
              {user.displayName.trim().charAt(0).toUpperCase() || "·"}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{user.displayName}</span>
              <span className={`block text-xs ${active === "settings" ? "" : "text-muted"}`} title={status.verified ? undefined : "Server unreachable: using the session saved on this device"}>
                Settings · {status.verified ? `v${health.report?.version ?? "0.0.1"}` : "offline, unverified"}
              </span>
            </span>
          </a>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="pt-safe sticky top-0 z-20 bg-canvas">
            <div className="flex items-center gap-2 px-4 pt-3 pb-2 md:px-8 md:pt-5">
              <h1 className={active === "home" ? "sr-only" : "min-w-0 flex-1 truncate text-[26px] leading-tight font-extrabold tracking-[-0.035em]"}>{current.label}</h1>
              {active === "home" && <span className="flex-1" />}
              <StatusIndicator online={online} health={health} sw={sw} sync={sync} />
              {active !== "ask" && <QuickTask online={online} />}
              <button type="button" onClick={() => setHelp(true)} aria-label="Keyboard shortcuts and help" className="grid size-9 place-items-center rounded-sm text-muted hover:bg-sunken hover:text-ink md:hidden">
                <Icon name="help" />
              </button>
            </div>
            {sync.rejected.length > 0 && (
              <div role="alert" className="flex items-start justify-between gap-3 border-y border-line bg-panel px-4 py-2 text-sm md:px-8">
                <ul className="text-bad">
                  {sync.rejected.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
                <button type="button" onClick={sync.dismiss} className="min-h-8 text-muted underline underline-offset-4">
                  Dismiss
                </button>
              </div>
            )}
            {sw.kind === "update" && (
              <div className="flex items-center justify-between gap-3 border-y border-line bg-panel px-4 py-2 text-sm md:px-8">
                <span>A new version of Directory is ready.</span>
                <button type="button" onClick={sw.apply} className="min-h-8 font-medium text-link underline underline-offset-4">
                  Reload to update
                </button>
              </div>
            )}
          </header>

          <div className="flex min-h-0 flex-1">
            <main ref={main} tabIndex={-1} className="paper min-w-0 flex-1 overflow-y-auto px-4 pt-3 pb-40 focus:outline-none md:px-8 md:pb-24">
              <div className="mx-auto max-w-6xl">
                {/* A crash stays inside the module; switching modules starts fresh. */}
                <ErrorBoundary key={active} module={active}>
                  <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
                    <View online={online} health={health} sw={sw} session={session} navigate={navigate} />
                  </Suspense>
                </ErrorBoundary>
              </div>
            </main>
          </div>

          {/* Tab bar (phone). Ask is the raised middle button. */}
          <nav aria-label="Tabs" className="pb-safe fixed inset-x-0 bottom-0 z-20 border-t-2 border-edge bg-panel md:hidden">
            <span aria-hidden className="block h-1.5 border-b-2 border-edge bg-pink" />
            <ul className="mx-auto flex max-w-md items-center">
              {TABS.map((id) => {
                const m = MODULES.find((x) => x.id === id)!;
                const isActive = id === active || (id === "modules" && !TABS.includes(active));
                if (id === "ask") {
                  return (
                    <li key={id} className="flex flex-1 justify-center">
                      <a
                        href="#/ask"
                        aria-label="Ask Directory"
                        aria-current={isActive ? "page" : undefined}
                        className="press hard my-1.5 grid size-12 place-items-center rounded-sm border-2 border-ink bg-ink text-canvas"
                      >
                        <Icon name="ask" size={26} />
                      </a>
                    </li>
                  );
                }
                return (
                  <li key={id} className="flex-1">
                    <a
                      href={`#/${id}`}
                      aria-current={isActive ? "page" : undefined}
                      className={`relative flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] ${isActive ? "font-bold text-ink" : "text-muted"}`}
                    >
                      {id === "modules" && <UnreadBadge />}
                      <span className={`grid h-7 w-11 place-items-center rounded-sm ${isActive ? "bg-accent text-accent-ink" : ""}`}>
                        <Icon name={m.icon} size={22} />
                      </span>
                      {m.label}
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
        </div>
      </div>
      <ShortcutsDialog open={help} onClose={() => setHelp(false)} />
      <ProposedToast />
    </PlayerProvider>
  );
}
