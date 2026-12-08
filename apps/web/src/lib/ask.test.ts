import { describe, expect, it } from "vitest";
import { askUrl } from "./ask";

describe("askUrl", () => {
  it("prefills the question, encoded", () => {
    expect(askUrl("claude", " What's due today & tomorrow? ")).toBe("https://claude.ai/new?q=What's%20due%20today%20%26%20tomorrow%3F");
    expect(askUrl("chatgpt", "plan my week")).toBe("https://chatgpt.com/?q=plan%20my%20week");
  });

  it("opens a plain new chat without a question", () => {
    expect(askUrl("claude", "  ")).toBe("https://claude.ai/new");
    expect(askUrl("chatgpt", "")).toBe("https://chatgpt.com/");
  });
});
