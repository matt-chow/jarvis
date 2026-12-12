import { describe, expect, it } from "vitest";
import { DEFAULT_MODULE, MODULES, canonicalHash, moduleFromHash } from "./modules";

describe("module registry", () => {
  it("has unique ids", () => {
    const ids = MODULES.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("resolves hashes", () => {
    expect(moduleFromHash("#/notes")).toBe("notes");
    expect(moduleFromHash("#files")).toBe("files");
    expect(moduleFromHash("#/tasks/sub?x=1")).toBe("tasks");
    expect(moduleFromHash("#/jarvis")).toBe(DEFAULT_MODULE); // retired (D-056)
    expect(moduleFromHash("")).toBe(DEFAULT_MODULE);
    expect(moduleFromHash("#/unknown")).toBe(DEFAULT_MODULE);
  });
});

describe("moved links (D-059)", () => {
  it("sends the old Together dashboard to the Together page and leaves the rest", () => {
    expect(canonicalHash("#/home?view=together")).toBe("#/together");
    expect(canonicalHash("#/home")).toBe("#/home");
    expect(canonicalHash("#/together?thread=t1")).toBe("#/together/chat?thread=t1");
    expect(canonicalHash("#/together?share=task:a")).toBe("#/together/settings?share=task:a");
    expect(canonicalHash("#/together/chat?thread=t1")).toBe("#/together/chat?thread=t1");
    expect(canonicalHash("#/together")).toBe("#/together");
    expect(canonicalHash("#/tasks?view=together")).toBe("#/tasks?view=together");
  });
});

describe("hash params", () => {
  it("reads query parameters from hash routes", async () => {
    const { hashParam } = await import("./modules");
    expect(hashParam("#/tasks?project=abc", "project")).toBe("abc");
    expect(hashParam("#/tasks", "project")).toBeUndefined();
    expect(hashParam("#/tasks?x=1", "project")).toBeUndefined();
  });
});
