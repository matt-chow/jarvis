import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_OWNERS, ownerName, readOwners } from "./owners";

const store = new Map<string, string>();
globalThis.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as Storage;
afterEach(() => store.clear());

describe("owner colours", () => {
  it("defaults, and drops unknown swatches", () => {
    expect(readOwners()).toEqual(DEFAULT_OWNERS);
    store.set("together:owners", JSON.stringify({ colour: { partner: "mint", me: "rainbow" }, label: { together: "Us" } }));
    const s = readOwners();
    expect(s.colour).toEqual({ me: "accent", partner: "mint", together: "mint" });
    expect(ownerName(s, "together", "Alex")).toBe("Us");
    expect(ownerName(s, "partner", "Alex")).toBe("Alex");
  });
  it("survives corrupt storage", () => {
    store.set("together:owners", "{");
    expect(readOwners()).toEqual(DEFAULT_OWNERS);
  });
});
