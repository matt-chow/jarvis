import { describe, expect, it } from "vitest";
import type { SharedItem } from "./api";
import { byWho, partnerItems } from "./couple";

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
