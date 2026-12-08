import { describe, expect, it } from "vitest";
import { isThread, mergeMessages, stillPending, unreadFor, type Message } from "./messages";

const m = (id: string, at: number, client_id = `c-${id}`): Message => ({ id, thread: "chat", author_id: "a", client_id, body: id, created_at: at });

describe("messages", () => {
  it("accepts chat and comment threads only", () => {
    expect(isThread("chat")).toBe(true);
    expect(isThread(`task:${"0".repeat(32)}`)).toBe(true);
    for (const bad of [undefined, "", "Chat", "task:", "task:xyz", `Task:${"0".repeat(32)}`]) expect(isThread(bad)).toBe(false);
  });

  it("merges pages without duplicates, oldest first", () => {
    const merged = mergeMessages([m("b", 2), m("a", 1)], [m("b", 2), m("c", 3)]);
    expect(merged.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });

  it("keeps queued sends until the server has them", () => {
    const pending = [{ thread: "chat", body: "x", client_id: "c-a" }, { thread: "chat", body: "y", client_id: "c-z" }];
    expect(stillPending(pending, [m("a", 1)]).map((p) => p.client_id)).toEqual(["c-z"]);
  });

  it("reads one thread's unread count", () => {
    const u = { total: 3, threads: [{ thread: "chat", count: 2, last_at: 1 }, { thread: "task:x", count: 1, last_at: 1 }] };
    expect(unreadFor(u, "chat")).toBe(2);
    expect(unreadFor(u, "event:y")).toBe(0);
    expect(unreadFor(undefined, "chat")).toBe(0);
  });
});
