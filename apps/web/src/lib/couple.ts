// The couple calendar (D-063, M3): the partner's shared events, their
// private time as anonymous busy blocks, and the All/Me/Partner/Together filter.
import type { Busy, SharedItem } from "./api";
import type { CalendarEvent } from "./calendar";
import { buildItems, type CalItem } from "./planner";
import { wallClock } from "./time";

export type Who = "all" | "me" | "partner" | "together";

/** The partner's Visible and Together events, plus busy time not already shown by one. */
export function partnerItems(shared: SharedItem[], busy: Busy[], from: string, to: string, zone: string): CalItem[] {
  const theirs = shared.filter((s) => s.kind === "event" && !s.mine);
  const level = new Map(theirs.map((s) => [s.item_id, s.level]));
  const events = theirs.map((s) => ({ ...(s.item as unknown as CalendarEvent), id: s.item_id }));
  const items: CalItem[] = buildItems({ events, blocks: [], tasks: [], from, to, zone }).map((i) => ({
    ...i,
    who: level.get(i.id) === "together" ? "together" : "partner",
    theirs: true,
  }));
  const shown = (date: string, a: number, b: number) =>
    items.some((i) => i.date === date && (i.start === null || (i.start <= a && (i.end ?? 1440) >= b)));
  const out = [...items];
  const block = (date: string, start: number | null, end: number | null, key: string) => {
    if (date < from || date > to || (start !== null && shown(date, start, end ?? 1440))) return;
    out.push({
      key, kind: "event", id: "", title: "Busy", date, start, end, fixed: true, repeating: false, done: false, skipped: false,
      taskId: null, projectId: null, fromPrev: false, toNext: false, who: "partner", theirs: true, busy: true,
    });
  };
  for (const b of busy) {
    const a = wallClock(b.start, zone);
    const z = wallClock(b.end, zone);
    if (b.all_day) block(a.date, null, null, `busy:${b.start}`);
    else if (a.date === z.date) block(a.date, a.minutes, z.minutes, `busy:${b.start}`);
    else {
      // shortcut: a busy time over more than two days shows only its first and last day.
      block(a.date, a.minutes, 1440, `busy:${b.start}:a`);
      if (z.minutes > 0) block(z.date, 0, z.minutes, `busy:${b.start}:z`);
    }
  }
  return out;
}

/** Me: everything you're in. Partner: theirs and joint. Together: joint only. */
export function byWho(items: CalItem[], who: Who): CalItem[] {
  if (who === "all") return items;
  return items.filter((i) => (who === "me" ? i.who !== "partner" : who === "partner" ? i.who !== undefined : i.who === "together"));
}
