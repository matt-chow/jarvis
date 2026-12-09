import { useState } from "react";
import type { ModuleProps } from "../App";
import { AssistantsPanel } from "../components/AssistantsPanel";
import { Panel, inputClass } from "../components/ui";
import { askUrl, type AssistantApp } from "../lib/ask";

const APPS: { id: AssistantApp; label: string }[] = [
  { id: "claude", label: "Ask Claude" },
  { id: "chatgpt", label: "Ask ChatGPT" },
];

/** Ask Directory (D-056): hand the question to Claude or ChatGPT; they reach Directory through the connector below. */
export function Ask({ online }: Pick<ModuleProps, "online">) {
  const [question, setQuestion] = useState("");
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="ask directory" className="lg:col-span-2">
        <p className="text-sm text-muted">
          Ask Claude or ChatGPT. Once its connector is set up below, it reads your planner and, if you allowed changes, makes them as you. Changes
          to shared things still wait for your partner.
        </p>
        <label className="mt-3 flex flex-col gap-1">
          <span className="label">Question</span>
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder="What's on my plate this week?"
            className={`${inputClass} py-2`}
          />
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          {APPS.map((a, i) => (
            <a
              key={a.id}
              href={askUrl(a.id, question)}
              target="_blank"
              rel="noopener noreferrer"
              className={`press edge inline-flex min-h-10 items-center rounded-full px-5 font-display text-[14px] font-bold ${i === 0 ? "hard bg-accent text-accent-ink" : "bg-panel hover:bg-sunken"}`}
            >
              {a.label}
            </a>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">Opens in a new tab with your question filled in. Nothing is sent until you send it there.</p>
      </Panel>
      <AssistantsPanel online={online} />
    </div>
  );
}
