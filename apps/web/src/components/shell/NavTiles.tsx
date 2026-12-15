import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { MODULES, SIDEBAR_GROUPS, sidebarModules, type ModuleId } from "../../lib/modules";
import { Icon, type IconName } from "../icons";

// Tile navigation (D-060): the reference's header icons. Each page is a yellow
// tile with an ink outline on its block shadow; the current page is pressed
// flat into the paper and turns pink. The Index tile opens every page.

/** Header tiles on wide screens; the rest live in the Index. */
export const HEADER_TILES: readonly { id: ModuleId; from?: "xl" }[] = [
  { id: "home" },
  { id: "together" },
  { id: "tasks" },
  { id: "calendar" },
  { id: "reminders", from: "xl" },
  { id: "notes", from: "xl" },
  { id: "budget", from: "xl" },
];

const SHOW = { xl: "hidden xl:flex" } as const;

const PRESSED = "bg-pink text-[#111111] translate-x-[3px] translate-y-[3px] shadow-none";

/** The tile face: a square with the icon; `on` is the pressed, current page ("below-xl": pressed only until the page's own tile appears at xl). */
export function TileFace({ icon, on, size = "md", tone = "accent", children }: { icon: IconName; on: boolean | "below-xl"; size?: "md" | "sm"; tone?: "accent" | "ink"; children?: ReactNode }) {
  const box = size === "md" ? "size-10" : "size-9";
  const fill =
    on === true
      ? PRESSED
      : on === "below-xl"
        ? `${PRESSED} xl:bg-ink xl:text-canvas xl:translate-x-0 xl:translate-y-0 xl:shadow-[3px_3px_0_0_var(--block)]`
        : tone === "ink"
          ? "bg-ink text-canvas shadow-[3px_3px_0_0_var(--block)]"
          : "bg-accent text-accent-ink shadow-[3px_3px_0_0_var(--block)]";
  return (
    <span className={`relative grid ${box} shrink-0 place-items-center rounded-md border-[2.5px] border-edge transition-[transform,box-shadow] duration-150 ease-[var(--ease-out)] group-hover:-translate-x-px group-hover:-translate-y-px group-active:translate-x-[3px] group-active:translate-y-[3px] group-active:shadow-none ${fill}`}>
      <Icon name={icon} size={size === "md" ? 20 : 19} strokeWidth={2} />
      {children}
    </span>
  );
}

export function NavTile({ id, active, badge, className = "" }: { id: ModuleId; active: boolean; badge?: ReactNode; className?: string }) {
  const m = MODULES.find((x) => x.id === id)!;
  return (
    <a
      href={`#/${id}`}
      aria-current={active ? "page" : undefined}
      className={`group flex w-[5rem] flex-col items-center gap-1.5 rounded-md py-1 focus-visible:outline-offset-0 ${className}`}
    >
      <TileFace icon={m.icon} on={active}>
        {badge}
      </TileFace>
      <span className={`font-display text-[10px] font-extrabold tracking-[0.08em] uppercase ${active ? "text-ink" : "text-ink/80"}`}>{id === "home" ? "Today" : m.label}</span>
    </a>
  );
}

export function HeaderTiles({ active, badge }: { active: ModuleId; badge: ReactNode }) {
  return (
    <>
      {HEADER_TILES.map(({ id, from }) => (
        <li key={id} className={from ? SHOW[from] : "flex"}>
          <NavTile id={id} active={id === active} badge={id === "together" ? badge : undefined} />
        </li>
      ))}
    </>
  );
}

/** The Index tile: every page, grouped, on one sticker. Closes on choice, Escape, or a click away. */
export function IndexTile({ active, onHelp }: { active: ModuleId; onHelp: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const tile = HEADER_TILES.find((t) => t.id === active);
  const pressed = open || !tile ? true : tile.from === "xl" ? "below-xl" : false;
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        box.current?.querySelector("button")?.focus();
      }
    };
    const nav = () => setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("hashchange", nav);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("hashchange", nav);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} className="group flex w-[5rem] flex-col items-center gap-1.5 rounded-md py-1">
        <TileFace icon="modules" on={pressed} tone="ink" />
        <span className="font-display text-[10px] font-extrabold tracking-[0.08em] text-ink/80 uppercase">Index</span>
      </button>
      {open && (
        <div id={id} role="dialog" aria-label="Every page" className="pop card raised absolute top-full right-0 z-40 mt-3 w-[min(40rem,calc(100vw-2rem))] p-5">
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            {SIDEBAR_GROUPS.filter((g) => g.group !== "system").map(({ group, label }) => (
              <div key={group}>
                <p className="label mb-1.5">{label ?? "Daily"}</p>
                <ul className="flex flex-col gap-0.5">
                  {sidebarModules(group).map((m) => (
                    <li key={m.id}>
                      <a
                        href={`#/${m.id}`}
                        aria-current={m.id === active ? "page" : undefined}
                        className={`flex min-h-9 items-center gap-3 rounded-md px-2 text-[15px] ${m.id === active ? "bg-accent font-bold text-accent-ink" : "hover:bg-sunken"}`}
                      >
                        <Icon name={m.icon} />
                        {m.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-2 border-t-2 border-edge pt-4">
            <a href="#/settings" className="press edge inline-flex min-h-9 items-center gap-2 rounded-full bg-panel px-4 font-display text-[13px] font-bold hover:bg-sunken">
              <Icon name="settings" size={16} /> Settings
            </a>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onHelp();
              }}
              aria-keyshortcuts="Shift+?"
              className="press edge inline-flex min-h-9 items-center gap-2 rounded-full bg-panel px-4 font-display text-[13px] font-bold hover:bg-sunken"
            >
              <Icon name="keyboard" size={16} /> Shortcuts <kbd className="text-xs text-muted">?</kbd>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
