/**
 * Ask Directory (D-056): Directory has no assistant of its own. A question
 * opens Claude or ChatGPT with the text prefilled; they answer through the
 * Directory connector (MCP, D-055) the person approved.
 */

export type AssistantApp = "claude" | "chatgpt";

const BASE: Record<AssistantApp, string> = {
  claude: "https://claude.ai/new",
  chatgpt: "https://chatgpt.com/",
};

/** The assistant's new-chat page, with `question` prefilled when there is one. */
export function askUrl(app: AssistantApp, question: string): string {
  const q = question.trim();
  return q ? `${BASE[app]}?q=${encodeURIComponent(q)}` : BASE[app];
}
