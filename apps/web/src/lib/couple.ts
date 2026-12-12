// The couple calendar (D-063, M3): the partner's shared events, their
// private time as anonymous busy blocks, and the All/Me/Partner/Together filter.
import type { Busy, Rhythm, SharedItem } from "./api";
import { addDays, type CalendarEvent } from "./calendar";
import { buildItems, type CalItem } from "./planner";
import { toMinutes, wallClock } from "./time";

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

/** Our Rhythm as soft markers on each matching day (not while paused). Never busy time. */
export function rhythmItems(r: Rhythm, from: string, to: string): CalItem[] {
  const out: CalItem[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (r.paused_until && d <= r.paused_until) continue;
    const day = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
    for (const s of r.slots.filter((s) => s.day === day)) {
      out.push({
        key: `rhythm:${d}:${s.start}`, kind: "event", id: "rhythm", title: s.label || "Our rhythm", date: d,
        start: toMinutes(s.start), end: toMinutes(s.end), fixed: false, repeating: true, done: false, skipped: false,
        taskId: null, projectId: null, fromPrev: false, toNext: false, who: "together", theirs: true,
      });
    }
  }
  return out;
}

/** Your items with joint events marked, then the partner's and Our Rhythm: the couple calendar's full set. */
export function coupleItems(mine: CalItem[], shared: SharedItem[], busy: Busy[], rhythm: Rhythm | undefined, from: string, to: string, zone: string): CalItem[] {
  const joint = new Set(shared.filter((s) => s.kind === "event" && s.mine && s.level === "together").map((s) => s.item_id));
  const marked = mine.map((i): CalItem => (i.kind === "event" && joint.has(i.id) ? { ...i, who: "together" } : i));
  return [...marked, ...partnerItems(shared, busy, from, to, zone), ...(rhythm ? rhythmItems(rhythm, from, to) : [])];
}

/**
 * Stretches of `date` inside `window` (minutes) when neither of you has anything
 * timed, at least `min` minutes long. An all-day busy block fills the day;
 * other all-day items, rhythm markers, deadlines and skipped sessions don't count.
 */
export function freeTogether(items: CalItem[], date: string, window: [number, number] = [8 * 60, 22 * 60], min = 60): [number, number][] {
  const taken: [number, number][] = [];
  for (const i of items) {
    if (i.date !== date || i.id === "rhythm" || i.skipped || i.kind === "deadline" || i.kind === "reminder") continue;
    if (i.start === null) {
      if (i.busy) return [];
      continue;
    }
    taken.push([i.start, i.end ?? i.start + 30]);
  }
  taken.sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let at = window[0];
  for (const [a, b] of taken) {
    if (a - at >= min) out.push([at, Math.min(a, window[1])]);
    at = Math.max(at, b);
    if (at >= window[1]) break;
  }
  if (window[1] - at >= min) out.push([at, window[1]]);
  return out.filter(([a, b]) => b - a >= min);
}
