import { describe, expect, it } from "vitest";
import type { SharedItem } from "./api";
import { byWho, coupleItems, freeTogether, partnerItems, rhythmItems } from "./couple";

const ev = (id: string, level: "visible" | "together", start: string, end: string): SharedItem =>
  ({
    kind: "event",
    item_id: id,
    level,
    mine: false,
    version: 1,
    item: { id, title: `T${id}`, start_date: "2031-03-04", end_date: "2031-03-04", start_time: start, end_time: end, location: "", notes: "", repeat: "none", repeat_until: null, timezone: "UTC" },
  }) as unknown as SharedItem;
const at = (hm: string) => Date.parse(`2031-03-04T${hm}:00Z`);

describe("partnerItems", () => {
  const items = partnerItems(
    [ev("1", "visible", "09:00", "10:00"), ev("2", "together", "19:00", "21:00")],
    [
      { start: at("09:00"), end: at("10:00"), all_day: false },
      { start: at("13:00"), end: at("14:30"), all_day: false },
    ],
    "2031-03-04",
    "2031-03-04",
    "UTC",
  );

  it("shows shared events and only the busy time no event explains", () => {
    expect(items.map((i) => [i.title, i.who, i.start])).toEqual([
      ["T1", "partner", 540],
      ["T2", "together", 1140],
      ["Busy", "partner", 780],
    ]);
    expect(items.every((i) => i.theirs)).toBe(true);
    expect(items[2].busy && items[2].end).toBe(870);
  });

  it("filters by who", () => {
    const mine = { ...items[0], who: undefined, theirs: undefined, key: "m" };
    const all = [mine, ...items];
    expect(byWho(all, "me").map((i) => i.key)).toEqual(["m", items[1].key]);
    expect(byWho(all, "partner")).toHaveLength(3);
    expect(byWho(all, "together").map((i) => i.title)).toEqual(["T2"]);
  });
});

describe("rhythmItems", () => {
  const r = { slots: [{ day: 4, start: "19:00", end: "22:00", label: "Date night" }], paused_until: null };
  it("marks each Friday, and skips the paused ones", () => {
    // 2026-12-11 and 2026-12-18 are Fridays.
    expect(rhythmItems(r, "2026-12-07", "2026-12-20").map((i) => [i.date, i.start, i.title])).toEqual([
      ["2026-12-11", 1140, "Date night"],
      ["2026-12-18", 1140, "Date night"],
    ]);
    expect(rhythmItems({ ...r, paused_until: "2026-12-11" }, "2026-12-07", "2026-12-20").map((i) => i.date)).toEqual(["2026-12-18"]);
  });
});

describe("freeTogether", () => {
  const busy = partnerItems([], [{ start: at("13:00"), end: at("14:30"), all_day: false }], "2031-03-04", "2031-03-04", "UTC");
  const mine = partnerItems([ev("9", "visible", "08:30", "10:00")], [], "2031-03-04", "2031-03-04", "UTC").map((i) => ({ ...i, who: undefined, theirs: undefined }));

  it("finds the gaps both of you have, inside waking hours", () => {
    expect(freeTogether([...busy, ...mine], "2031-03-04")).toEqual([
      [600, 780],
      [870, 1320],
    ]);
  });
  it("drops gaps shorter than the minimum and ignores rhythm markers", () => {
    const rhythm = rhythmItems({ slots: [{ day: 1, start: "10:00", end: "12:00", label: "" }], paused_until: null }, "2031-03-04", "2031-03-04");
    expect(freeTogether([...busy, ...mine, ...rhythm], "2031-03-04", [600, 800], 30)).toEqual([[600, 780]]);
  });
  it("has nothing free on an all-day busy day", () => {
    const allDay = partnerItems([], [{ start: at("00:00"), end: at("23:59"), all_day: true }], "2031-03-04", "2031-03-04", "UTC");
    expect(freeTogether(allDay, "2031-03-04")).toEqual([]);
  });
});

describe("coupleItems", () => {
  it("marks your joint events and adds the partner's", () => {
    const mine = partnerItems([ev("5", "visible", "08:00", "09:00")], [], "2031-03-04", "2031-03-04", "UTC").map((i) => ({ ...i, who: undefined, theirs: undefined }));
    const shared = [{ ...ev("5", "together", "08:00", "09:00"), mine: true }, ev("6", "visible", "12:00", "13:00")];
    const all = coupleItems(mine, shared, [], undefined, "2031-03-04", "2031-03-04", "UTC");
    expect(all.map((i) => [i.id, i.who])).toEqual([
      ["5", "together"],
      ["6", "partner"],
    ]);
  });
});
