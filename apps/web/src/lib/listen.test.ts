import { describe, expect, it } from "vitest";
import { clockOffset, correction, expectedSeconds, type ListenSession } from "./listen";

const session = (over: Partial<ListenSession> = {}): ListenSession => ({
  queue: ["a"],
  track: 0,
  playing: true,
  position_ms: 10_000,
  at: 1_000,
  version: 1,
  updated_by: null,
  ...over,
});

describe("listen clock", () => {
  it("estimates the server clock from a round trip", () => {
    expect(clockOffset(100, 300, 5_200)).toBe(5_000);
  });

  it("moves the position only while playing", () => {
    expect(expectedSeconds(session(), 4_000)).toBe(13);
    expect(expectedSeconds(session({ playing: false }), 4_000)).toBe(10);
    expect(expectedSeconds(session(), 0)).toBe(10); // never backwards
  });

  it("seeks big gaps and nudges the speed for small ones", () => {
    expect(correction(10, 12)).toEqual({ seek: 12 });
    expect(correction(10, 10.5)).toEqual({ rate: 1.05 });
    expect(correction(10.5, 10)).toEqual({ rate: 0.95 });
    expect(correction(10, 10.05)).toEqual({ rate: 1 });
  });
});
