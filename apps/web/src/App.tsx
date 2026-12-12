import { Suspense, lazy, useEffect, useRef, useState, type ComponentType } from "react";
import { AuthScreen } from "./components/AuthScreen";
import { AuthorizeScreen, isAuthorizeRoute } from "./components/AuthorizeScreen";
import { JoinScreen } from "./components/JoinScreen";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Icon } from "./components/icons";
import { installGlobalErrorReporting } from "./hooks/reportError";
import { api } from "./lib/api";
import { ChatDock } from "./components/ChatDock";
import { MiniPlayer, PlayerProvider } from "./components/Player";
import { QuickTask } from "./components/QuickTask";
import { ShortcutsDialog } from "./components/shell/ShortcutsDialog";
import { ProposedToast } from "./components/ProposedToast";
import { StatusIndicator } from "./components/shell/StatusIndicator";
import { HeaderTiles, IndexTile, TileFace } from "./components/shell/NavTiles";
import { Wordmark } from "./components/ui";
import { useHealth, type HealthState } from "./hooks/useHealth";
import { useOnline } from "./hooks/useOnline";
import { useSession, type SessionApi } from "./hooks/useSession";
import { useSync } from "./hooks/useSync";
import { useUnread } from "./hooks/useUnread";
import { useServiceWorker, type SwState } from "./hooks/useServiceWorker";
import { inviteFromHash, isJoinRoute } from "./lib/household";
import { MODULES, TABS, canonicalHash, moduleFromHash, type ModuleId } from "./lib/modules";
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
const Categories = lazy(() => import("./modules/Categories").then((m) => ({ default: m.Categories })));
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
  categories: Categories,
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
function UnreadBadge() {
  const total = useUnread()?.total ?? 0;
  if (total === 0) return null;
  return (
    <span aria-label={`${total} unread`} className="absolute -top-2.5 -right-2.5 grid h-5 min-w-5 place-items-center rounded-full border-2 border-canvas bg-ink px-1 font-display text-[10px] font-black text-canvas">
      {total}
    </span>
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
  // D-063: the one-time move of older items to Visible. The server runs it once per person.
  const verified = session.status.kind === "signed-in" && session.status.verified;
  useEffect(() => {
    if (verified && online) void api.migratePrivacy().catch(() => {});
  }, [verified, online]);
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
        <p className="flex items-center gap-3 motion-safe:animate-pulse"><Wordmark /></p>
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
        className="sr-only z-50 rounded-full bg-ink px-4 py-2 text-sm text-canvas focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </button>
      <div className="flex h-full flex-col">
        {/* The header band: logo left, page tiles right, a full-width ink rule under it. */}
        <header className="pt-safe relative z-20 shrink-0 border-b-2 border-edge bg-canvas">
          <div className="mx-auto flex max-w-[84rem] items-center gap-3 px-4 py-3 md:gap-5 md:px-8 md:py-4">
            <a href="#/home" className="group mr-auto flex items-center gap-3 rounded-md">
              <Wordmark />
            </a>
            <StatusIndicator online={online} health={health} sw={sw} sync={sync} />
            {active !== "ask" && <QuickTask online={online} />}
            <nav aria-label="Pages" className="hidden lg:block">
              <ul className="flex items-end gap-1">
                <HeaderTiles active={active} badge={<UnreadBadge />} />
                <li className="flex">
                  <IndexTile active={active} onHelp={() => setHelp(true)} />
                </li>
              </ul>
            </nav>
            <a
              href="#/settings"
              aria-label={`Settings, signed in as ${user.displayName}`}
              aria-current={active === "settings" ? "page" : undefined}
              title={status.verified ? `${user.displayName} · v${health.report?.version ?? "0.0.1"}` : "Server unreachable: using the session saved on this device"}
              className="press hard grid size-9 shrink-0 place-items-center rounded-full border-[2.5px] border-edge bg-mint font-display text-sm font-black text-[#111111]"
            >
              {user.displayName.trim().charAt(0).toUpperCase() || "·"}
            </a>
            <button type="button" onClick={() => setHelp(true)} aria-label="Keyboard shortcuts and help" className="press edge grid size-9 place-items-center rounded-full bg-panel hover:bg-sunken lg:hidden">
              <Icon name="help" />
            </button>
          </div>
          {sync.rejected.length > 0 && (
            <div role="alert" className="flex items-start justify-between gap-3 border-t-2 border-edge bg-panel px-4 py-2 text-sm md:px-8">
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
            <div className="flex items-center justify-between gap-3 border-t-2 border-edge bg-accent px-4 py-2 text-sm text-accent-ink md:px-8">
              <span>A new version of Directory is ready.</span>
              <button type="button" onClick={sw.apply} className="min-h-8 font-bold underline underline-offset-4">
                Reload to update
              </button>
            </div>
          )}
        </header>

        <main ref={main} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto focus:outline-none">
          {active !== "home" && active !== "together" && (
            <div className="mx-auto max-w-[84rem] px-4 pt-6 md:px-8 md:pt-10">
              <h1 className="display text-[34px] md:text-[52px]">
                {current.label}
                <span aria-hidden>.</span>
              </h1>
              <p className="mt-2 hidden max-w-2xl text-[15px] text-muted md:block">{current.summary}</p>
            </div>
          )}
          <div className={active === "home" ? "" : `mx-auto max-w-[84rem] px-4 pt-5 pb-40 md:px-8 md:pt-8 ${active === "together" ? "lg:pb-8" : "lg:pb-24"}`}>
            {active === "home" && <h1 className="sr-only">Home</h1>}
            {/* A crash stays inside the module; switching modules starts fresh. */}
            <ErrorBoundary key={active} module={active}>
              <Suspense fallback={<p className="label py-10 text-muted">Loading…</p>}>
                <View online={online} health={health} sw={sw} session={session} navigate={navigate} />
              </Suspense>
            </ErrorBoundary>
          </div>
        </main>

        {active !== "music" && <MiniPlayer />}
        {status.kind === "signed-in" && active !== "together" && <ChatDock me={status.user.id} online={online} />}

        {/* Tab bar (phone): the same tiles along the bottom edge. Ask is the ink tile in the middle. Together has its own (D-064). */}
        <nav aria-label="Tabs" className={`pb-safe fixed inset-x-0 bottom-0 z-20 border-t-2 border-edge bg-canvas lg:hidden ${active === "together" ? "hidden" : ""}`}>
          <ul className="mx-auto flex max-w-md items-center px-1 pt-2 pb-1">
            {TABS.map((id) => {
              const m = MODULES.find((x) => x.id === id)!;
              const isActive = id === active || (id === "modules" && !TABS.includes(active));
              return (
                <li key={id} className="flex flex-1 justify-center">
                  <a
                    href={`#/${id}`}
                    aria-label={id === "ask" ? "Ask Directory" : undefined}
                    aria-current={isActive ? "page" : undefined}
                    className="group flex min-h-14 flex-col items-center gap-1"
                  >
                    <TileFace icon={m.icon} on={isActive} size="sm" tone={id === "ask" ? "ink" : "accent"}>
                      {id === "modules" && <UnreadBadge />}
                    </TileFace>
                    <span className="font-display text-[10px] font-extrabold tracking-[0.06em] uppercase">{id === "home" ? "Today" : id === "modules" ? "Index" : m.label}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
      <ShortcutsDialog open={help} onClose={() => setHelp(false)} />
      <ProposedToast />
    </PlayerProvider>
  );
}
