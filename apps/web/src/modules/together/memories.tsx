import { useState } from "react";
import { Button, Empty, inputClass, Panel } from "../../components/ui";
import { api, type JarItem, type SharedItem } from "../../lib/api";
import { localDate } from "../../lib/tasks";
import { jarView } from "../../lib/together";
import type { Run } from "./parts";

const TILT = ["-rotate-2", "rotate-1", "-rotate-1", "rotate-2"];
const TAPE = ["bg-accent", "bg-pink", "bg-mint"];
const pretty = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "long", timeZone: "UTC" });

/** Memories (D-064 M5): a scrapbook or a timeline of what happened, with past joint events one tap from becoming a memory. */
export function Memories({ items, shared, busy, run }: { items: JarItem[]; shared: SharedItem[]; busy: boolean; run: Run }) {
  const list = jarView(items, "").timeline;
  const [mode, setMode] = useState<"scrapbook" | "timeline">("scrapbook");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(localDate());
  const today = localDate();
  const kept = new Set(list.map((i) => `${i.date}|${i.title}`));
  // Past joint events not on the timeline yet, newest first.
  const past = shared
    .filter((s) => s.kind === "event" && s.level === "together" && typeof s.item.start_date === "string" && s.item.start_date < today)
    .map((s) => ({ id: s.item_id, title: String(s.item.title ?? "Event"), date: String(s.item.start_date) }))
    .filter((e) => !kept.has(`${e.date}|${e.title}`))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 6);
  const keep = (t: string, d: string) => run(() => api.addToJar({ kind: "memory", title: t, date: d }), "Added to your timeline.");
  const years = [...new Set(list.map((i) => (i.date ?? "").slice(0, 4)))];
  const remove = (i: JarItem) => (
    <Button variant="ghost" className="min-h-8 px-2 text-xs" aria-label={`Remove ${i.title}`} disabled={busy} onClick={() => void run(() => api.removeFromJar(i.id), "Removed.")}>
      Remove
    </Button>
  );
  return (
    <div className="grid gap-[var(--gap-grid)] lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section aria-label="Our memories" className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label="Show as" className="flex gap-1">
            {(["scrapbook", "timeline"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => setMode(m)}
                className={`min-h-8 rounded-full border-2 px-3 text-xs font-bold capitalize ${mode === m ? "border-edge bg-accent text-accent-ink" : "border-edge text-ink hover:bg-sunken"}`}
              >
                {m}
              </button>
            ))}
          </div>
          <span className="ml-auto font-mono text-xs text-muted">{list.length} memories</span>
        </div>
        {list.length === 0 ? (
          <Empty title="Nothing here yet">Dates from the jar land here once they happen, or add a memory of your own.</Empty>
        ) : mode === "scrapbook" ? (
          years.map((y) => (
            <div key={y} className="mb-6">
              <h2 className="mb-3 font-display text-2xl font-extrabold tracking-[-0.03em]">{y}</h2>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-5">
                {list
                  .filter((i) => (i.date ?? "").startsWith(y))
                  .map((i, n) => (
                    <li key={i.id} className={`relative rounded-sm border-2 border-edge bg-panel p-3 pt-5 shadow-[3px_3px_0_var(--block)] motion-safe:transition-transform motion-safe:hover:rotate-0 ${TILT[n % 4]}`}>
                      <span aria-hidden className={`absolute -top-2 left-1/2 h-4 w-14 -translate-x-1/2 rotate-[-3deg] border border-edge/40 opacity-80 ${TAPE[n % 3]}`} />
                      <p className="font-mono text-[11px] uppercase tracking-wide text-muted">{i.date && pretty(i.date)}</p>
                      <p className="mt-1 font-display text-lg font-extrabold leading-tight tracking-[-0.02em]">{i.title}</p>
                      {i.note && <p className="mt-1 text-sm text-muted">{i.note}</p>}
                      <div className="mt-2 -mb-1 flex justify-end">{remove(i)}</div>
                    </li>
                  ))}
              </ul>
            </div>
          ))
        ) : (
          <ol className="relative ml-2 border-l-2 border-edge pl-5">
            {list.map((i) => (
              <li key={i.id} className="relative pb-4">
                <span aria-hidden className="absolute -left-[1.72rem] top-1.5 size-3 rounded-full border-2 border-edge bg-accent" />
                <p className="font-mono text-xs text-muted">{i.date && pretty(i.date)}</p>
                <div className="flex flex-wrap items-baseline gap-2">
                  <p className="min-w-0 flex-1 font-semibold">{i.title}</p>
                  {remove(i)}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
      <div className="flex flex-col gap-[var(--gap-grid)]">
        <Panel title="Add a memory">
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (title.trim() && date) void keep(title, date).then(() => setTitle(""));
            }}
          >
            <input aria-label="A memory" className={`${inputClass} w-full`} maxLength={120} placeholder="A memory" value={title} onChange={(e) => setTitle(e.target.value)} />
            <div className="flex gap-2">
              <input aria-label="When" type="date" className={`${inputClass} min-w-0 flex-1`} max={today} value={date} onChange={(e) => setDate(e.target.value)} />
              <Button type="submit" disabled={busy || !title.trim() || !date}>
                Add
              </Button>
            </div>
          </form>
        </Panel>
        <Panel title="From your calendar">
          {past.length === 0 ? (
            <p className="text-sm text-muted">Past Together events show here so you can keep them.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line text-sm">
              {past.map((e) => (
                <li key={e.id} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 flex-1">
                    {e.title}
                    <span className="block font-mono text-xs text-muted">{pretty(e.date)}</span>
                  </span>
                  <Button className="min-h-8 px-3 text-xs" disabled={busy} onClick={() => void keep(e.title, e.date)}>
                    Keep
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
