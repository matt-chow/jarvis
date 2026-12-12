import { DEFAULT_OWNERS, ownerName, SWATCH_FILL, type Owner, type OwnerStyle } from "../../lib/owners";
import type { CalItem } from "../../lib/planner";
import { clockLabel } from "../../lib/time";

/** The prefix that marks an all-day row item: "◆ " for a deadline, "🔔 9:00 " for a reminder. */
export function itemMark(i: CalItem): string {
  if (i.kind === "deadline") return "◆ ";
  if (i.kind === "reminder") return `🔔 ${i.at !== undefined ? `${clockLabel(i.at)} ` : ""}`;
  return "";
}

/** "Monday 2 November" */
export const longDay = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/** "Mon" */
export const shortDay = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString([], { weekday: "short", timeZone: "UTC" });

/** "2 Nov" */
export const shortDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString([], { day: "numeric", month: "short", timeZone: "UTC" });

/** "commitment", "flexible event", "work session", "fixed session", "focus block", "deadline". */
export function itemKindLabel(i: CalItem): string {
  if (i.busy) return "partner busy";
  if (i.theirs) return i.who === "together" ? "joint, your partner's" : "your partner's";
  switch (i.kind) {
    case "event":
      return `${i.fixed ? "commitment" : "flexible event"}${i.repeating ? ", repeats" : ""}`;
    case "block":
      return i.taskId ? (i.fixed ? "fixed work session" : "work session") : i.fixed ? "fixed focus block" : "focus block";
    case "deadline":
      return "task deadline";
    case "reminder":
      return `reminder${i.repeating ? ", repeats" : ""}`;
  }
}

/**
 * Colours (D-060): commitments are solid stickers with an ink edge, flexible time is dashed,
 * events are yellow, work sessions pink, deadlines outlined. Tokens only (D-046).
 */
export function itemTone(i: CalItem): string {
  if (i.busy) return "border-2 border-dashed border-edge bg-sunken text-muted";
  if (i.theirs) return "border-2 border-edge bg-panel text-ink";
  if (i.kind === "reminder") return `border-2 border-dotted border-warn bg-panel ${i.done ? "text-muted" : "text-ink"}`;
  if (i.kind === "deadline") return `border-2 border-edge bg-panel ${i.done ? "text-muted" : "text-ink"}`;
  if (i.kind === "event") return i.fixed ? "border-2 border-edge bg-accent text-accent-ink" : "border-2 border-dashed border-edge bg-panel text-ink";
  return i.fixed ? "border-2 border-edge bg-pink text-[#111111]" : "border-2 border-dashed border-pink bg-panel text-ink";
}

/** Ownership colour (D-064): you, your partner, together, and anonymous busy time. Text always says who too. */
export function ownerTone(i: CalItem, style: OwnerStyle = DEFAULT_OWNERS): string {
  if (i.busy) return "hatch border-2 border-edge/60 text-muted";
  if (i.id === "rhythm") return "border-2 border-dashed border-edge bg-mint/40 text-ink";
  const fill = SWATCH_FILL[style.colour[ownerOf(i)]];
  return `border-2 border-edge ${fill} ${i.who === undefined && !i.fixed ? "border-dashed" : ""}`;
}

export const ownerOf = (i: CalItem): Owner => (i.who === "together" ? "together" : i.who === "partner" ? "partner" : "me");

/** Who an item belongs to, in words. */
export function ownerLabel(i: CalItem, partnerName: string, style: OwnerStyle = DEFAULT_OWNERS): string {
  if (i.busy) return `${ownerName(style, "partner", partnerName)} · busy`;
  if (i.id === "rhythm") return "Our rhythm";
  return ownerName(style, ownerOf(i), partnerName);
}

/** The Calendar's tone in couple mode: owner colours for shared time, kind colours for your own. */
export const coupleTone = (style: OwnerStyle) => (i: CalItem) => (i.who !== undefined || i.busy || i.id === "rhythm" ? ownerTone(i, style) : itemTone(i));
