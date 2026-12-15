import { useState } from "react";
import { Button, Empty, inputClass, Panel } from "../../components/ui";
import { Icon } from "../../components/icons";
import { api, type JarItem, type JarStep, type Rhythm, type SharedItem } from "../../lib/api";
import { localDate, shortDate } from "../../lib/tasks";
import { jarView } from "../../lib/together";
import { addDays, Weekend, type Run } from "./parts";

const FAV = "together:jar-favourites";
const readFavs = (): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(FAV) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
type Filter = "all" | "fav" | "fresh" | "later";
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The jar, drawn by hand: glass, lid, and a slip per idea (up to 12). */
function JarArt({ count, shaking }: { count: number; shaking: number }) {
  const slips = Array.from({ length: Math.min(count, 12) }, (_, i) => i);
  const fills = ["var(--accent)", "var(--pink)", "var(--mint)", "var(--panel)"];
  return (
    <svg key={shaking} viewBox="0 0 160 190" aria-hidden className={`h-44 w-auto ${shaking ? "jar-shake" : ""}`}>
      <rect x="38" y="8" width="84" height="22" rx="4" fill="var(--edge)" />
      <rect x="44" y="12" width="72" height="4" rx="2" fill="var(--muted)" opacity=".5" />
      <path d="M46 30 h68 v10 c22 8 30 24 30 46 v74 c0 14 -10 22 -24 22 H40 c-14 0 -24 -8 -24 -22 V86 c0 -22 8 -38 30 -46 z" fill="var(--sunken)" stroke="var(--edge)" strokeWidth="3" />
      {slips.map((i) => {
        const x = 28 + (i % 4) * 24 + ((i * 7) % 6);
        const y = 158 - Math.floor(i / 4) * 16 - ((i * 13) % 5);
        return <rect key={i} x={x} y={y} width="26" height="12" rx="2" fill={fills[i % 4]} stroke="var(--edge)" strokeWidth="2" transform={`rotate(${((i * 29) % 40) - 20} ${x + 13} ${y + 6})`} />;
      })}
      <path d="M32 92 c0 -14 4 -24 14 -30" fill="none" stroke="var(--panel)" strokeWidth="5" strokeLinecap="round" opacity=".7" />
    </svg>
  );
}

/** Datebook (D-064 M5): the Date Jar with a draw, filters and favourites, invitations, rituals and the weekend. */
export function Datebook({ items, shared, rhythm, me, partnerName, busy, run }: { items: JarItem[]; shared: SharedItem[]; rhythm?: Rhythm; me: string; partnerName: string; busy: boolean; run: Run }) {
  const v = jarView(items, me);
  const [title, setTitle] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [favs, setFavs] = useState(readFavs);
  const [drawn, setDrawn] = useState<{ id: string; n: number }>();
  const [inviting, setInviting] = useState<string>();
  const [date, setDate] = useState(addDays(localDate(), 1));
  const step = (i: JarItem, s: JarStep, ok: string) => run(() => api.jarStep(i.id, s), ok);
  const toggleFav = (id: string) => {
    const next = favs.includes(id) ? favs.filter((f) => f !== id) : [...favs, id];
    setFavs(next);
    localStorage.setItem(FAV, JSON.stringify(next));
  };
  const shown = v.jar.filter((i) => (filter === "fav" ? favs.includes(i.id) : filter === "fresh" ? i.status === "open" : filter === "later" ? i.status === "later" : true));
  const pick = drawn && v.jar.find((i) => i.id === drawn.id);
  const draw = () => setDrawn({ id: shown[Math.floor(Math.random() * shown.length)].id, n: (drawn?.n ?? 0) + 1 });
  const inviteForm = (i: JarItem) => (
    <span className="flex flex-wrap items-center gap-2">
      <input aria-label={`Day for ${i.title}`} type="date" className={inputClass} min={localDate()} value={date} onChange={(e) => setDate(e.target.value)} />
      <Button variant="primary" disabled={busy || !date} onClick={() => void step(i, { action: "invite", date }, `Asked ${partnerName}.`).then(() => setInviting(undefined))}>
        Ask
      </Button>
      <Button variant="ghost" onClick={() => setInviting(undefined)}>
        Cancel
      </Button>
    </span>
  );
  const filters: [Filter, string][] = [
    ["all", `All ${v.jar.length}`],
    ["fav", "Favourites"],
    ["fresh", "Never tried"],
    ["later", "Not this time"],
  ];
  const invites = v.forMe.length + v.asked.length + v.planned.length;
  return (
    <div className="grid gap-[var(--gap-grid)] lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <Panel title="Date jar">
        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-end">
          <JarArt count={v.jar.length} shaking={drawn?.n ?? 0} />
          <div className="flex w-full min-w-0 flex-1 flex-col gap-2">
            {pick ? (
              <div key={drawn!.n} className="slip-draw relative rounded-sm border-2 border-edge bg-panel p-4 shadow-[3px_3px_0_var(--block)]" role="status">
                <span aria-hidden className="absolute inset-x-3 top-1/2 border-t border-dashed border-line" />
                <p className="label">You drew</p>
                <p className="font-display text-2xl font-extrabold tracking-[-0.02em]">{pick.title}</p>
                {pick.note && <p className="text-sm text-muted">{pick.note}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  {inviting === pick.id ? inviteForm(pick) : (
                    <Button variant="primary" disabled={busy} onClick={() => setInviting(pick.id)}>
                      Invite {partnerName}
                    </Button>
                  )}
                  <Button variant="ghost" onClick={() => setDrawn(undefined)}>
                    Fold it back
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted">{v.jar.length ? `${v.jar.length} ideas inside. Shake it and draw one.` : "The jar is empty. Add an idea either of you would enjoy."}</p>
            )}
            <Button disabled={!shown.length} onClick={draw}>
              Shake & draw{filter !== "all" ? ` (${filters.find((f) => f[0] === filter)![1].toLowerCase()})` : ""}
            </Button>
          </div>
        </div>
        <form
          className="mt-4 flex gap-2"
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
        <div role="radiogroup" aria-label="Show" className="mt-4 flex flex-wrap gap-1">
          {filters.map(([f, label]) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={filter === f}
              onClick={() => setFilter(f)}
              className={`min-h-8 rounded-full border-2 px-3 text-xs font-bold ${filter === f ? "border-edge bg-accent text-accent-ink" : "border-edge text-ink hover:bg-sunken"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {shown.length === 0 ? (
          <p className="mt-3 text-sm text-muted">{filter === "fav" ? "Star an idea to keep it here (favourites stay on this device)." : "Nothing in this pile."}</p>
        ) : (
          <ul className="mt-2 flex flex-col divide-y divide-line">
            {shown.map((i) => (
              <li key={i.id} className={`flex flex-wrap items-center gap-2 py-2 text-sm ${pick?.id === i.id ? "bg-sunken" : ""}`}>
                <button type="button" aria-pressed={favs.includes(i.id)} aria-label={`Favourite ${i.title}`} onClick={() => toggleFav(i.id)} className={`grid size-8 place-items-center rounded-sm ${favs.includes(i.id) ? "text-ink" : "text-muted hover:text-ink"}`}>
                  <Icon name="star" size={18} className={favs.includes(i.id) ? "fill-accent" : ""} />
                </button>
                <span className="min-w-0 flex-1 max-sm:basis-2/3">
                  {i.title}
                  {i.status === "later" && <span className="ml-2 font-mono text-xs text-muted">not this time</span>}
                </span>
                {inviting === i.id ? inviteForm(i) : (
                  <Button className="min-h-8 px-3 text-xs" disabled={busy} onClick={() => setInviting(i.id)}>
                    Invite {partnerName}
                  </Button>
                )}
                <Button variant="ghost" className="min-h-8 px-2 text-xs" aria-label={`Remove ${i.title}`} disabled={busy} onClick={() => void run(() => api.removeFromJar(i.id), "Removed.")}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted">An invitation never books time. To hold it, add it to the calendar.</p>
      </Panel>
      <div className="flex flex-col gap-[var(--gap-grid)]">
        <Panel title={`Invitations${invites ? ` · ${invites}` : ""}`}>
          {invites === 0 ? (
            <p className="text-sm text-muted">No open invitations. Draw an idea and invite {partnerName}.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {v.forMe.map((i) => (
                <li key={i.id} className="rounded-sm border-2 border-edge bg-sunken p-3">
                  <p>
                    <span className="font-semibold">{i.title}</span> <span className="font-mono text-xs text-muted">{partnerName} asks · {i.date && shortDate(i.date)}</span>
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button variant="primary" disabled={busy} onClick={() => void step(i, { action: "yes" }, "You're in.")}>
                      I'm in
                    </Button>
                    <Button disabled={busy} onClick={() => void step(i, { action: "later" }, "Not this time. It's back in the jar.")}>
                      Not this time
                    </Button>
                  </div>
                </li>
              ))}
              {v.planned.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1">
                    {i.title} <span className="font-mono text-xs text-muted">you're both in · {i.date && shortDate(i.date)}</span>
                  </span>
                  <Button className="min-h-8 px-3 text-xs" disabled={busy} onClick={() => void step(i, { action: "done" }, "On your timeline.")}>
                    It happened
                  </Button>
                  <Button variant="ghost" className="min-h-8 px-2 text-xs" disabled={busy} onClick={() => void step(i, { action: "reopen" }, "Back in the jar.")}>
                    Put back
                  </Button>
                </li>
              ))}
              {v.asked.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1">
                    {i.title} <span className="font-mono text-xs text-muted">asked {partnerName} · {i.date && shortDate(i.date)}</span>
                  </span>
                  <Button variant="ghost" className="min-h-8 px-2 text-xs" disabled={busy} onClick={() => void step(i, { action: "reopen" }, "Invitation withdrawn.")}>
                    Withdraw
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Weekend shared={shared} jar={items} rhythm={rhythm} />
        <Panel title="Rituals">
          {rhythm?.slots.length ? (
            <ul className="flex flex-col gap-1 text-sm">
              {rhythm.slots.map((s, n) => (
                <li key={n} className="flex gap-3">
                  <span className="w-10 font-mono text-xs leading-5 text-muted">{DAYS[s.day]}</span>
                  <span className="flex-1">{s.label || "Our rhythm"}</span>
                  <span className="font-mono text-xs leading-5 text-muted">
                    {s.start}–{s.end}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No rituals yet">A standing date night or Sunday walk shows on both calendars without booking time.</Empty>
          )}
          {rhythm?.paused_until && <p className="mt-2 text-xs text-muted">Paused until {rhythm.paused_until}.</p>}
          <a className="mt-2 inline-block text-sm text-link underline" href="#/together/calendar">
            Edit in Calendar › Our rhythm
          </a>
        </Panel>
      </div>
    </div>
  );
}
