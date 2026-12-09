import { useCallback, useEffect, useState } from "react";
import { reportIfUnauthorized } from "../hooks/useSession";
import { api } from "../lib/api";
import { formatMinutes, localDate, type PlanPick } from "../lib/tasks";
import { Button } from "../components/ui";

/**
 * Suggested next (Home): the deterministic
 * planner's top picks for today (GET /tasks/plan, read-only, D-041). "Not now"
 * moves to the next pick; nothing is changed until the task itself is opened.
 */
export function SuggestCard({ online }: { online: boolean }) {
  const [picks, setPicks] = useState<PlanPick[]>();
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const plan = await api.planTasks(localDate());
      setPicks(plan.picks.slice(0, 3));
      setIndex(0);
    } catch (e) {
      reportIfUnauthorized(e);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (online) void load();
  }, [online, load]);

  const pick = picks?.[index];
  const reasons = pick?.factors.map((f) => f.reason).slice(0, 2).join(" · ");

  return (
    <section aria-label="Suggested next" className="card flex flex-col p-[var(--pad-card)]">
      <header className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-extrabold tracking-[-0.02em]">Suggested next</h2>
        {picks && picks.length > 1 && pick && (
          <span className="font-mono text-[11px] text-muted">
            {index + 1} of {picks.length}
          </span>
        )}
      </header>

      {!online ? (
        <p className="mt-3 text-[17px] leading-snug">Suggestions need a connection. Your tasks still work offline.</p>
      ) : failed ? (
        <div className="mt-3">
          <p className="text-[17px] leading-snug">Couldn't plan your day just now.</p>
          <div className="mt-4">
            <Button onClick={() => void load()}>Try again</Button>
          </div>
        </div>
      ) : !picks ? (
        <p className="mt-3 text-[17px] leading-snug text-muted" aria-busy="true">
          Looking at your day…
        </p>
      ) : !pick ? (
        <div className="mt-3">
          <p className="text-[17px] leading-snug">{picks.length === 0 ? "Nothing open. Nice." : "That's everything for now."}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <a href="#/ask" className={linkButton}>
              Ask Directory
            </a>
            {picks.length > 0 && <Button onClick={() => setIndex(0)}>Start over</Button>}
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-1 flex-col">
          <p className="text-[19px] leading-snug font-bold tracking-[-0.01em]">
            Start with <span className="hl">{pick.title}</span>
            {pick.estimated ? `, about ${formatMinutes(pick.minutes)}` : ""}.
          </p>
          {reasons && <p className="mt-1.5 text-sm text-muted">{reasons}</p>}
          <div className="mt-auto flex flex-wrap gap-2 pt-4">
            <a href={`#/tasks?task=${encodeURIComponent(pick.task_id)}`} className={linkButton}>
              Open task
            </a>
            <Button onClick={() => setIndex((i) => i + 1)}>Not now</Button>
          </div>
        </div>
      )}
    </section>
  );
}

/** A link styled as the primary Button (same classes, so the page has one button language). */
const linkButton =
  "press edge hard inline-flex min-h-9 items-center justify-center rounded-sm bg-accent px-4 text-[13px] font-bold text-accent-ink hover:brightness-[0.96]";
