import { describe, expect, it } from "vitest";
import type { JarItem, Ledger, Proposal, SharedItem, TogetherOverview } from "./api";
import { activities, categoryLevel, ledgerMonths, ledgerRows, defaultLevel, describeProposal, doneByLine, eventFromSlot, inbox, jarView, levelMessage, navOf, ours, sectionFromHash, togetherMessage, weekendOf } from "./together";

const p = (over: Partial<Proposal>): Proposal => ({
  id: "p",
  proposer_id: "a",
  recipient_id: "b",
  action: "share",
  kind: "task",
  item_id: "t1",
  owner_id: "a",
  payload: {},
  base_version: null,
  status: "pending",
  counter_of: null,
  note: "",
  result: null,
  created_at: 1,
  decided_at: null,
  decided_by: null,
  ...over,
});

const shared: SharedItem[] = [
  { kind: "task", item_id: "t1", owner_id: "a", omit: [], detail: "full", assignee_id: null, shared_at: 1, level: "together", comments: true, completion: "single", version: 1, item: { title: "Groceries" }, mine: true },
];

describe("together (D-052)", () => {
  it("splits proposals by who has to act", () => {
    const o: TogetherOverview = {
      me: "b",
      partner: "a",
      shared,
      zones: [],
      proposals: [p({ id: "1" }), p({ id: "2", proposer_id: "b", recipient_id: "a" }), p({ id: "3", status: "accepted" })],
    };
    const { forMe, waiting, recent } = inbox(o);
    expect([forMe.map((x) => x.id), waiting.map((x) => x.id), recent.map((x) => x.id)]).toEqual([["1"], ["2"], ["3"]]);
  });

  it("describes a change with the shared title and the new values", () => {
    expect(describeProposal(p({ action: "update", payload: { item: { due_date: null, title: "Big shop" } } }), shared)).toBe(
      "Change task “Big shop”: due date → none, title → Big shop",
    );
    expect(describeProposal(p({ action: "delete" }), shared)).toBe("Delete shared task “Groceries”");
  });

  it("turns a slot into an event in the proposer's zone", () => {
    const slot = {
      start: 0,
      end: 0,
      local: [
        { zone: "Europe/Paris", date: "2031-03-04", time: "19:30" },
        { zone: "America/New_York", date: "2031-03-04", time: "13:30" },
      ],
    };
    expect(eventFromSlot(slot, "America/New_York", 90, "Call")).toEqual({
      title: "Call",
      start_date: "2031-03-04",
      end_date: "2031-03-04",
      start_time: "13:30",
      end_time: "15:00",
      timezone: "America/New_York",
    });
    expect(eventFromSlot({ ...slot, local: [{ zone: "UTC", date: "2031-03-04", time: "23:00" }] }, "UTC", 120, "Late")).toBeUndefined();
  });

  it("names budget items by name or payee (D-053)", () => {
    expect(describeProposal(p({ kind: "budget_goal", payload: { item: { name: "Trip" } } }), [])).toBe("Share goal “Trip”");
    expect(describeProposal(p({ kind: "budget_transaction", payload: { item: { payee: "Market" } } }), [])).toBe("Share expense “Market”");
  });

  it("explains server codes", () => {
    expect(togetherMessage("stale")).toMatch(/changed/);
    expect(togetherMessage("weird")).toBe("Request failed (weird).");
  });
});

describe("visibility levels (D-063)", () => {
  it("uses the module preference, else the system default, else private", () => {
    expect(defaultLevel("task", undefined)).toBe("visible");
    expect(defaultLevel("task", { task: "private" })).toBe("private");
    expect(defaultLevel("budget_transaction", undefined)).toBe("private");
    expect(defaultLevel("note", { task: "visible" })).toBe("private");
  });
  it("names the errors a person can act on", () => {
    expect(levelMessage("no_partner")).toBe("Invite a partner first.");
    expect(levelMessage("weird")).toMatch(/Try again/);
  });
});

describe("category levels (D-063)", () => {
  const cats = [
    { id: "home", visibility: "together" as const },
    { id: "garden", parent_id: "home" },
    { id: "me", visibility: null },
  ];
  it("takes the category's level, else its parent's, else none", () => {
    expect(categoryLevel(["garden"], cats)).toBe("together");
    expect(categoryLevel(["me"], cats)).toBeUndefined();
    expect(categoryLevel([], undefined)).toBeUndefined();
  });
});

describe("per-person completion (D-063)", () => {
  it("says who is still to do their part", () => {
    expect(doneByLine([], "a", "Sam")).toBe("Nobody yet");
    expect(doneByLine(["a"], "a", "Sam")).toBe("Waiting on Sam");
    expect(doneByLine(["b"], "a", "Sam")).toBe("Sam is done");
    expect(doneByLine(["a", "b"], "a", "Sam")).toBe("Both done");
  });
});

describe("ours", () => {
  const s = (kind: string, id: string, level: "visible" | "together", item: Record<string, unknown>) => ({ kind, item_id: id, level, item }) as unknown as SharedItem;
  it("keeps joint open tasks by due date, this week's joint events, and joint habits", () => {
    const o = ours(
      [
        s("task", "a", "together", { status: "todo", due_date: null }),
        s("task", "b", "together", { status: "todo", due_date: "2026-12-12" }),
        s("task", "c", "together", { status: "done" }),
        s("task", "d", "visible", { status: "todo" }),
        s("event", "e", "together", { start_date: "2026-12-20", start_time: "19:00" }),
        s("event", "f", "together", { start_date: "2026-12-13", start_time: "09:00" }),
        s("event", "g", "together", { start_date: "2026-12-10" }),
        s("habit", "h", "together", {}),
      ],
      "2026-12-11",
    );
    expect(o.tasks.map((t) => t.item_id)).toEqual(["b", "a"]);
    expect(o.events.map((t) => t.item_id)).toEqual(["f"]);
    expect(o.habits.map((t) => t.item_id)).toEqual(["h"]);
  });
});

describe("jarView and weekendOf", () => {
  const j = (id: string, status: string, extra: Record<string, unknown> = {}) => ({ id, kind: "idea", status, date: null, invited_by: null, ...extra }) as unknown as JarItem;
  it("sorts the jar into places", () => {
    const v = jarView(
      [j("a", "open"), j("b", "later"), j("c", "invited", { invited_by: "me" }), j("d", "invited", { invited_by: "you" }), j("e", "done", { date: "2025-01-01" }), j("f", "done", { kind: "memory", date: "2026-01-01" })],
      "me",
    );
    expect([v.jar, v.asked, v.forMe, v.timeline].map((l) => l.map((i) => i.id))).toEqual([["a", "b"], ["c"], ["d"], ["f", "e"]]);
  });
  it("finds the weekend", () => {
    expect(weekendOf("2026-12-11")).toEqual(["2026-12-12", "2026-12-13"]); // Friday
    expect(weekendOf("2026-12-12")).toEqual(["2026-12-12", "2026-12-13"]); // Saturday
    expect(weekendOf("2026-12-13")).toEqual(["2026-12-13"]); // Sunday
  });
});

describe("Together sections (D-064)", () => {
  it("reads the section from the hash, defaulting to the overview", () => {
    expect(sectionFromHash("#/together")).toBe("overview");
    expect(sectionFromHash("#/together/chat?thread=chat")).toBe("chat");
    expect(sectionFromHash("#/together/finances")).toBe("finances");
    expect(sectionFromHash("#/together/nope")).toBe("overview");
  });
  it("keeps a saved order, drops unknown ids and always keeps settings", () => {
    expect(navOf(undefined)[0]).toBe("overview");
    expect(navOf(["chat", "bogus", "overview"])).toEqual(["chat", "overview", "settings"]);
    expect(navOf(["settings", "chat"])).toEqual(["settings", "chat"]);
  });
});

describe("activities", () => {
  const s = (kind: string, id: string, level: "visible" | "together", mine: boolean, item: Record<string, unknown>) => ({ kind, item_id: id, level, mine, item }) as unknown as SharedItem;
  const all = [
    s("task", "a", "together", true, { status: "done" }),
    s("task", "b", "together", false, { status: "todo", due_date: "2026-12-20" }),
    s("task", "c", "visible", true, { status: "todo" }),
    s("task", "d", "visible", false, { status: "todo" }),
    s("budget_goal", "g", "together", true, { saved: 50, target: 200 }),
    s("habit", "h", "visible", true, {}),
  ];
  it("filters by tab and view, open first", () => {
    const ours = activities(all, "tasks", "ours");
    expect(ours.list.map((x) => x.item_id)).toEqual(["b", "a"]);
    expect(ours.progress).toEqual({ value: 1, of: 2 });
    expect(activities(all, "tasks", "mine").list.map((x) => x.item_id)).toEqual(["c"]);
    expect(activities(all, "tasks", "partner").list.map((x) => x.item_id)).toEqual(["d"]);
    expect(activities(all, "tasks", "all").list).toHaveLength(4);
  });
  it("sums goal money", () => {
    expect(activities(all, "goals", "all").progress).toEqual({ value: 50, of: 200 });
    expect(activities(all, "projects", "all").list).toEqual([]);
  });
});

describe("ledger", () => {
  const ledger: Ledger = {
    balance: 0,
    splits: [
      { item_id: "t1", paid_by: "me", amount: 40, split: 20, date: "2026-12-03" },
      { item_id: "t2", paid_by: "p", amount: 30, split: 15, date: "2026-11-20" },
      { item_id: "t3", paid_by: "me", amount: 99, split: 50, date: "2025-01-01" },
    ],
    settlements: [{ id: "s1", from_id: "p", to_id: "me", amount: 5, date: "2026-12-05", note: "", created_at: 0 }],
  };
  it("totals the last months by payer, across a year boundary", () => {
    const m = ledgerMonths(ledger, "me", "2026-12-12", 3);
    expect(m).toEqual([
      { month: "2026-10", mine: 0, theirs: 0 },
      { month: "2026-11", mine: 0, theirs: 30 },
      { month: "2026-12", mine: 40, theirs: 0 },
    ]);
    expect(ledgerMonths(ledger, "me", "2026-01-15", 2)[0].month).toBe("2025-12");
  });
  it("merges splits and settlements newest first", () => {
    expect(ledgerRows(ledger).map((r) => r.id)).toEqual(["s1", "t1", "t2", "t3"]);
  });
});
