/** Owner preferences (mirrors directory-core `preferences`). */
import type { Hours } from "./planner";
import type { Level, ShareKind } from "./api";

export type WidgetId = "capture" | "today" | "reminders" | "habits" | "notes" | "budget" | "music" | "status" | "modules";

/** Widget order (unlisted = hidden) and which shown widgets span the full width. */
export interface Layout<W extends string = WidgetId> {
  widgets: W[];
  wide?: W[];
}

export type TogetherWidgetId = "approvals" | "shared" | "costs" | "free" | "partner" | "ours" | "rhythm" | "jar" | "timeline" | "weekend";

export interface Preferences {
  dashboard?: Layout;
  /** The Together dashboard (D-054). */
  together?: Layout<TogetherWidgetId>;
  /** Together's section order; unlisted sections are hidden (D-064). */
  together_nav?: Layout<string>;
  /** Working hours for slot suggestions (D-047). */
  planner?: Hours;
  /** How JARVIS schedules sessions (D-048). */
  jarvis?: JarvisPrefs;
  /** Module defaults for new items (D-063); missing kinds use the system default. */
  privacy?: Partial<Record<ShareKind, Level>>;
}

/** Mirrors directory-core `preferences::JarvisPrefs`. */
export interface JarvisPrefs {
  /** `HH:MM`: no session ends after this. */
  avoid_after?: string;
  /** Free minutes kept around a session, 0–120. */
  break_minutes: number;
  /** Assumed length of a task without an estimate, 15–480. */
  default_task_minutes?: number;
  /** Most session minutes planned on one day, 30–960. */
  max_daily_minutes?: number;
  /** Fill the earliest free time first instead of spreading across days. */
  earliest_first: boolean;
}

/** `null` resets a field to its default; omitted fields are unchanged. */
export interface PreferencesPatch {
  dashboard?: Layout | null;
  together?: Layout<TogetherWidgetId> | null;
  together_nav?: Layout<string> | null;
  planner?: Hours | null;
  jarvis?: JarvisPrefs | null;
  privacy?: Partial<Record<ShareKind, Level>> | null;
}

export const WIDGETS: readonly { id: WidgetId; label: string; summary: string }[] = [
  { id: "capture", label: "Capture", summary: "Quick capture to the inbox." },
  { id: "today", label: "Today", summary: "Today's events, and tasks due or overdue." },
  { id: "reminders", label: "Reminders", summary: "Overdue and upcoming reminders, to complete or snooze." },
  { id: "habits", label: "Habits", summary: "Today's habits, to check off." },
  { id: "notes", label: "Recent notes", summary: "The notes you edited last." },
  { id: "budget", label: "Budget", summary: "This month's spending, income, and net." },
  { id: "music", label: "Music", summary: "The record player: what is playing, with play, pause, and seek." },
  { id: "status", label: "System status", summary: "API, database, storage, and offline readiness." },
  { id: "modules", label: "Modules", summary: "Every module, with its offline support." },
];

export const DEFAULT_WIDGETS: WidgetId[] = ["today", "reminders", "capture", "habits", "notes", "budget", "music", "status", "modules"];

export const DEFAULT_WIDE: WidgetId[] = ["modules"];

export const widgetsOf = (p: Preferences | undefined): WidgetId[] => p?.dashboard?.widgets ?? DEFAULT_WIDGETS;

/** The layout with sizes filled in (older saved layouts have none). */
export const layoutOf = (p: Preferences | undefined): Required<Layout> => ({ widgets: widgetsOf(p), wide: p?.dashboard?.wide ?? DEFAULT_WIDE });

export function applyPreferencesPatch(p: Preferences, patch: PreferencesPatch): Preferences {
  const next = { ...p };
  if (patch.dashboard === null) delete next.dashboard;
  else if (patch.dashboard) next.dashboard = patch.dashboard;
  if (patch.together === null) delete next.together;
  else if (patch.together) next.together = patch.together;
  if (patch.together_nav === null) delete next.together_nav;
  else if (patch.together_nav) next.together_nav = patch.together_nav;
  if (patch.planner === null) delete next.planner;
  else if (patch.planner) next.planner = { ...patch.planner, work_days: [...new Set(patch.planner.work_days)].sort((a, b) => a - b) };
  if (patch.jarvis === null) delete next.jarvis;
  else if (patch.jarvis) next.jarvis = patch.jarvis;
  if (patch.privacy === null) delete next.privacy;
  else if (patch.privacy) next.privacy = patch.privacy;
  return next;
}

/** Drag and drop (D-059): put `id` where `target` is; the widgets between shift by one. */
export function placeWidget<W extends string>(widgets: W[], id: W, target: W): W[] {
  const i = widgets.indexOf(id);
  const j = widgets.indexOf(target);
  if (i < 0 || j < 0 || i === j) return widgets;
  const next = widgets.filter((w) => w !== id);
  next.splice(j, 0, id);
  return next;
}

/** Move a widget up (-1) or down (+1) in the layout. */
export function moveWidget<W extends string>(widgets: W[], id: W, by: -1 | 1): W[] {
  const i = widgets.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= widgets.length) return widgets;
  const next = [...widgets];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export const TOGETHER_WIDGETS: readonly { id: TogetherWidgetId; label: string; summary: string }[] = [
  { id: "approvals", label: "Approvals", summary: "Proposals waiting for you or your partner." },
  { id: "partner", label: "Partner today", summary: "When your partner is busy today (times only)." },
  { id: "shared", label: "Shared", summary: "What you share, and sharing something new." },
  { id: "costs", label: "Shared costs", summary: "Who owes whom, and paying back." },
  { id: "free", label: "Find a time", summary: "Times you're both free." },
  { id: "ours", label: "Ours", summary: "Joint tasks, this week's plans together, and joint habits." },
  { id: "rhythm", label: "Our rhythm", summary: "Time you keep for each other, and a pause." },
  { id: "weekend", label: "Our weekend", summary: "Saturday and Sunday: joint plans, rhythm and dates." },
  { id: "jar", label: "Date jar", summary: "Date ideas, a random pick, and soft invitations." },
  { id: "timeline", label: "Our timeline", summary: "Dates that happened, and memories." },
];

/** Below the calendar-first Overview (D-064): nothing by default, so it fits one screen; add widgets in Edit layout. */
export const DEFAULT_TOGETHER: TogetherWidgetId[] = [];
export const DEFAULT_TOGETHER_WIDE: TogetherWidgetId[] = [];

export const togetherLayoutOf = (p: Preferences | undefined): Required<Layout<TogetherWidgetId>> => ({
  widgets: p?.together?.widgets ?? DEFAULT_TOGETHER,
  wide: p?.together?.wide ?? DEFAULT_TOGETHER_WIDE,
});
