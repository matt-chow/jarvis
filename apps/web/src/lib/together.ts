// Together (D-052): what the partner sees, what waits for whom, and free time
// in both zones. Pure helpers, unit-tested; the screen is modules/Together.tsx.
import type { JarItem, Ledger, Level, Proposal, ShareKind, SharedItem, Slot, TogetherOverview } from "./api";

export type SharedKind = "task" | "event" | "file" | "budget_category" | "budget_transaction" | "budget_goal";

/** Proposals split by who has to act. */
export function inbox(o: TogetherOverview): { forMe: Proposal[]; waiting: Proposal[]; recent: Proposal[] } {
  const open = (p: Proposal) => p.status === "pending" || p.status === "applying";
  return {
    forMe: o.proposals.filter((p) => open(p) && p.recipient_id === o.me),
    waiting: o.proposals.filter((p) => open(p) && p.proposer_id === o.me),
    recent: o.proposals.filter((p) => !open(p)).slice(0, 10),
  };
}

const KIND: Record<string, string> = { task: "task", event: "event", file: "file", budget_category: "budget category", budget_transaction: "expense", budget_goal: "goal" };

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);

/** The item's title from the proposal itself, else from the shared copy. */
export function proposalTitle(p: Proposal, shared: SharedItem[]): string {
  const item = p.payload.item ?? {};
  const fromShare = shared.find((s) => s.kind === p.kind && s.item_id === p.item_id)?.item ?? {};
  const name = (i: Record<string, unknown>) => str(i.title) ?? str(i.name) ?? str(i.payee);
  return name(item) ?? name(fromShare) ?? `a ${KIND[p.kind] ?? p.kind}`;
}

/** One line: "Share task “Groceries”", "Change event “Dinner”: start_time → 19:30". */
export function describeProposal(p: Proposal, shared: SharedItem[]): string {
  const kind = KIND[p.kind] ?? p.kind;
  const title = `“${proposalTitle(p, shared)}”`;
  switch (p.action) {
    case "share":
      return `Share ${kind} ${title}`;
    case "unshare":
      return `Stop sharing ${kind} ${title}`;
    case "create":
      return `New shared ${kind} ${title}`;
    case "delete":
      return `Delete shared ${kind} ${title}`;
    case "assign":
      return `Assign ${kind} ${title}`;
    case "update": {
      const fields = Object.entries(p.payload.item ?? {})
        .filter(([k]) => k !== "id")
        .map(([k, v]) => `${k.replace(/_/g, " ")} → ${v === null || v === "" ? "none" : String(v)}`);
      return `Change ${kind} ${title}${fields.length ? `: ${fields.join(", ")}` : ""}`;
    }
  }
}

/** "Sat 4 Mar 19:00 · 03:00 Sun" style: each partner's local start. */
export function slotLabel(slot: Slot): string[] {
  return slot.local.map((l) => {
    const d = new Date(`${l.date}T00:00:00Z`);
    const day = d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
    return `${day} ${l.time} (${l.zone})`;
  });
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The event a slot becomes, in the proposer's own zone. */
export function eventFromSlot(slot: Slot, zone: string, minutes: number, title: string): Record<string, unknown> | undefined {
  const local = slot.local.find((l) => l.zone === zone) ?? slot.local[0];
  if (!local) return undefined;
  const [h, m] = local.time.split(":").map(Number);
  const end = h * 60 + m + minutes;
  // Waking hours end at 22:00, so a slot never crosses midnight in its own zone.
  if (end > 24 * 60) return undefined;
  return {
    title,
    start_date: local.date,
    end_date: local.date,
    start_time: local.time,
    end_time: end === 24 * 60 ? "23:59" : `${pad(Math.floor(end / 60))}:${pad(end % 60)}`,
    timezone: local.zone,
  };
}

/** Fields a counter may change, by kind. */
export const COUNTER_FIELDS: Record<SharedKind, string[]> = {
  task: ["title", "due_date"],
  event: ["title", "start_date", "start_time", "end_time", "location"],
  budget_category: ["monthly_budget"],
  budget_transaction: ["amount", "split", "date"],
  budget_goal: ["name", "target", "saved", "target_date"],
  file: [],
};

/** Counter fields holding money in minor units (typed as decimals). */
export const MONEY_FIELDS = new Set(["monthly_budget", "amount", "split", "target", "saved"]);

const MESSAGES: Record<string, string> = {
  no_partner: "Invite your partner first (Settings › Partner).",
  stale: "The item changed after this was proposed, so it wasn't applied. Propose it again.",
  in_progress: "This is being applied right now. Refresh in a moment.",
  not_pending: "This was already decided.",
  not_recipient: "Only your partner can answer this.",
  session_required: "Sign in with a passkey to answer proposals.",
  not_proposer: "Only the person who proposed this can withdraw it.",
  exists: "That's already shared or already proposed.",
  invalid_input: "That change isn't valid.",
  not_found: "That's no longer there.",
};

export const togetherMessage = (code: string): string => MESSAGES[code] ?? `Request failed (${code}).`;

/** Kinds whose new items take a level (D-063), with the system default. */
export const PRIVACY_MODULES: readonly { kind: ShareKind; label: string; system: Level }[] = [
  { kind: "event", label: "Calendar", system: "visible" },
  { kind: "task", label: "Tasks", system: "visible" },
  { kind: "habit", label: "Habits", system: "visible" },
  { kind: "budget_goal", label: "Goals", system: "visible" },
  { kind: "project", label: "Projects", system: "visible" },
];

/** The level a new item gets: the module preference, else the system default. */
export const defaultLevel = (kind: ShareKind, prefs: Partial<Record<ShareKind, Level>> | undefined): Level =>
  prefs?.[kind] ?? PRIVACY_MODULES.find((m) => m.kind === kind)?.system ?? "private";

/** Why the one-time move kept an item private, in words. */
export const EXCEPTION_REASON: Record<string, string> = {
  access_revoked: "you stopped sharing it",
  proposal_pending: "a sharing request is still open",
  previously_shared: "it was shared before",
  share_not_accepted: "a share was declined",
};

/** A visibility error in words. */
export function levelMessage(code: string): string {
  if (code === "no_partner") return "Invite a partner first.";
  if (code === "not_found") return "Only the owner can change this.";
  if (code === "session_required") return "Sign in on this device to change this.";
  if (code === "exists") return "A request for this is already waiting.";
  return "Couldn't change who sees this. Try again.";
}

/** A new item's level from its categories: the first one (or its parent) that sets one. */
export function categoryLevel(ids: readonly string[], categories: readonly { id: string; parent_id?: string | null; visibility?: Level | null }[] | undefined): Level | undefined {
  const byId = new Map((categories ?? []).map((c) => [c.id, c]));
  for (const id of ids) {
    const c = byId.get(id);
    const v = c?.visibility ?? (c?.parent_id ? byId.get(c.parent_id)?.visibility : undefined);
    if (v) return v;
  }
  return undefined;
}

/** Who has done their part of a per-person joint task. */
export function doneByLine(doneBy: string[], me: string, partnerName: string): string {
  const mine = doneBy.includes(me);
  const theirs = doneBy.some((u) => u !== me);
  if (mine && theirs) return "Both done";
  if (mine) return `Waiting on ${partnerName}`;
  if (theirs) return `${partnerName} is done`;
  return "Nobody yet";
}

/** The "Ours" widget (D-063, M4): joint tasks still open, joint events in the next week, joint habits. */
export function ours(shared: SharedItem[], today: string): { tasks: SharedItem[]; events: SharedItem[]; habits: SharedItem[] } {
  const joint = shared.filter((s) => s.level === "together");
  const week = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const str = (s: SharedItem, k: string) => (typeof s.item[k] === "string" ? (s.item[k] as string) : "");
  return {
    tasks: joint.filter((s) => s.kind === "task" && !["done", "cancelled"].includes(str(s, "status"))).sort((a, b) => (str(a, "due_date") || "9").localeCompare(str(b, "due_date") || "9")),
    // shortcut: a repeating event shows only if its first day is this week; expand with buildItems if couples miss them.
    events: joint.filter((s) => s.kind === "event" && str(s, "start_date") >= today && str(s, "start_date") <= week).sort((a, b) => `${str(a, "start_date")}${str(a, "start_time")}`.localeCompare(`${str(b, "start_date")}${str(b, "start_time")}`)),
    habits: joint.filter((s) => s.kind === "habit"),
  };
}

export const ACTIVITY_TABS = [
  { id: "tasks", label: "Tasks", kind: "task" },
  { id: "habits", label: "Habits", kind: "habit" },
  { id: "goals", label: "Goals", kind: "budget_goal" },
  { id: "projects", label: "Projects", kind: "project" },
] as const;
export type ActivityTab = (typeof ACTIVITY_TABS)[number]["id"];
export type ActivityView = "all" | "mine" | "partner" | "ours";

/** Activities (D-064 M5): one tab's shared items for a view, with progress (done of total; goals sum saved of target). */
export function activities(shared: SharedItem[], tab: ActivityTab, view: ActivityView) {
  const kind = ACTIVITY_TABS.find((t) => t.id === tab)!.kind;
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const list = shared.filter(
    (s) => s.kind === kind && (view === "all" || (view === "ours" ? s.level === "together" : s.level !== "together" && s.mine === (view === "mine"))),
  );
  const done = (s: SharedItem) => s.item.status === "done" || s.item.status === "archived" || (kind === "budget_goal" && num(s.item.saved) >= num(s.item.target) && num(s.item.target) > 0);
  // Open first, then by due date; finished items sink.
  list.sort((a, b) => Number(done(a)) - Number(done(b)) || String(a.item.due_date ?? "9").localeCompare(String(b.item.due_date ?? "9")));
  const progress =
    kind === "budget_goal"
      ? { value: list.reduce((n, s) => n + num(s.item.saved), 0), of: list.reduce((n, s) => n + num(s.item.target), 0) }
      : { value: list.filter(done).length, of: list.length };
  return { list, progress, done };
}

/** Shared spending per month for the last `n` months up to `today`: what each partner paid on split expenses. */
export function ledgerMonths(ledger: Ledger, me: string, today: string, n = 6) {
  const [y, m] = today.split("-").map(Number);
  const months = Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1));
    return { month: d.toISOString().slice(0, 7), mine: 0, theirs: 0 };
  });
  for (const l of ledger.splits) {
    const row = months.find((x) => x.month === l.date.slice(0, 7));
    if (row) row[l.paid_by === me ? "mine" : "theirs"] += l.amount;
  }
  return months;
}

/** Splits and settlements as one ledger, newest first. */
export function ledgerRows(ledger: Ledger) {
  return [
    ...ledger.splits.map((l) => ({ type: "split" as const, id: l.item_id, date: l.date, who: l.paid_by, amount: l.amount, share: l.split })),
    ...ledger.settlements.map((s) => ({ type: "settle" as const, id: s.id, date: s.date, who: s.from_id, amount: s.amount, share: 0, note: s.note })),
  ].sort((a, b) => b.date.localeCompare(a.date));
}

/** Date Jar items by place (D-063, M6): still in the jar, invitations, and the timeline (newest first). */
export function jarView(items: JarItem[], me: string) {
  return {
    jar: items.filter((i) => i.kind === "idea" && (i.status === "open" || i.status === "later")),
    forMe: items.filter((i) => i.status === "invited" && i.invited_by !== me),
    asked: items.filter((i) => i.status === "invited" && i.invited_by === me),
    planned: items.filter((i) => i.status === "yes").sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "")),
    timeline: items.filter((i) => i.status === "done").sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")),
  };
}

/** This weekend's Saturday and Sunday, or the coming one on a weekday (only Sunday left on a Sunday). */
export function weekendOf(today: string): string[] {
  const t = Date.parse(`${today}T00:00:00Z`);
  const dow = new Date(t).getUTCDay();
  const day = (n: number) => new Date(t + n * 86_400_000).toISOString().slice(0, 10);
  return dow === 0 ? [today] : [day(6 - dow), day(7 - dow)];
}

/** Together's sections (D-064), in the default order. Settings can't be hidden. */
export type Section = "overview" | "calendar" | "chat" | "activities" | "finances" | "datebook" | "memories" | "music" | "settings";
export const SECTIONS: readonly { id: Section; label: string; summary: string }[] = [
  { id: "overview", label: "Overview", summary: "This week at a glance, and what needs an answer." },
  { id: "calendar", label: "Calendar", summary: "Both schedules, free time, and our rhythm." },
  { id: "chat", label: "Chat", summary: "The conversation, and comments on shared items." },
  { id: "activities", label: "Activities", summary: "Tasks, habits, goals and projects." },
  { id: "finances", label: "Finances", summary: "Shared spending, splits and settling up." },
  { id: "datebook", label: "Datebook", summary: "The date jar, invitations and plans." },
  { id: "memories", label: "Memories", summary: "What you've done together." },
  { id: "music", label: "Music", summary: "Listen together." },
  { id: "settings", label: "Settings", summary: "Navigation, layout and sharing." },
];
const SECTION_IDS = SECTIONS.map((s) => s.id);

/** `#/together/chat?thread=…` → "chat"; anything else in Together → "overview". */
export function sectionFromHash(hash: string): Section {
  const id = hash.replace(/^#?\/?together\/?/, "").split(/[/?]/)[0];
  return SECTION_IDS.includes(id as Section) ? (id as Section) : "overview";
}

/** A partner's saved section order (unknown ids dropped); Settings is always reachable. */
export function navOf(saved: readonly string[] | undefined): Section[] {
  const list = (saved ?? SECTION_IDS).filter((id): id is Section => SECTION_IDS.includes(id as Section));
  return list.includes("settings") ? list : [...list, "settings"];
}
