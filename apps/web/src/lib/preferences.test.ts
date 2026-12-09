import { describe, expect, it } from "vitest";
import { applyPreferencesPatch, DEFAULT_TOGETHER, DEFAULT_WIDGETS, moveWidget, placeWidget, togetherLayoutOf, widgetsOf } from "./preferences";

describe("dashboard preferences", () => {
  it("defaults, patches, and resets", () => {
    expect(widgetsOf(undefined)).toEqual(DEFAULT_WIDGETS);
    const custom = applyPreferencesPatch({}, { dashboard: { widgets: ["today"] } });
    expect(widgetsOf(custom)).toEqual(["today"]);
    expect(applyPreferencesPatch(custom, {})).toEqual(custom);
    expect(widgetsOf(applyPreferencesPatch(custom, { dashboard: null }))).toEqual(DEFAULT_WIDGETS);
  });

  it("keeps the Together layout separate from mine", () => {
    expect(togetherLayoutOf(undefined).widgets).toEqual(DEFAULT_TOGETHER);
    const p = applyPreferencesPatch({ dashboard: { widgets: ["today"] } }, { together: { widgets: ["costs"], wide: ["costs"] } });
    expect(togetherLayoutOf(p)).toEqual({ widgets: ["costs"], wide: ["costs"] });
    expect(widgetsOf(p)).toEqual(["today"]);
    expect(togetherLayoutOf(applyPreferencesPatch(p, { together: null })).widgets).toEqual(DEFAULT_TOGETHER);
  });

  it("moves widgets within bounds", () => {
    expect(moveWidget(["capture", "today", "notes"], "today", -1)).toEqual(["today", "capture", "notes"]);
    expect(moveWidget(["capture", "today"], "capture", -1)).toEqual(["capture", "today"]);
    expect(moveWidget(["capture", "today"], "today", 1)).toEqual(["capture", "today"]);
  });

  it("drops a dragged widget in the target's place", () => {
    expect(placeWidget(["today", "reminders", "capture", "notes"], "notes", "reminders")).toEqual(["today", "notes", "reminders", "capture"]);
    expect(placeWidget(["today", "reminders", "capture", "notes"], "today", "capture")).toEqual(["reminders", "capture", "today", "notes"]);
    expect(placeWidget(["today", "notes"], "today", "today")).toEqual(["today", "notes"]);
    expect(placeWidget(["today", "notes"], "today", "capture")).toEqual(["today", "notes"]);
  });
});

describe("jarvis preferences", () => {
  it("sets and removes them by patch", () => {
    const j = { break_minutes: 5, earliest_first: false };
    const set = applyPreferencesPatch({}, { jarvis: j });
    expect(set.jarvis).toEqual(j);
    expect(applyPreferencesPatch(set, {})).toEqual(set);
    expect(applyPreferencesPatch(set, { jarvis: null })).toEqual({});
  });
});
