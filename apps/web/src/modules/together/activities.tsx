import { useState } from "react";
import { Empty } from "../../components/ui";
import { useUnread } from "../../hooks/useUnread";
import type { TogetherOverview } from "../../lib/api";
import { formatMoney } from "../../lib/budget";
import { threadOf, unreadFor } from "../../lib/messages";
import { ACTIVITY_TABS, activities, type ActivityTab, type ActivityView } from "../../lib/together";
import { SharedRow } from "./parts";

type Run = Parameters<typeof SharedRow>[0]["run"];

const MAKE: Record<ActivityTab, { href: string; label: string }> = {
  tasks: { href: "#/tasks", label: "Tasks" },
  habits: { href: "#/habits", label: "Habits" },
  goals: { href: "#/budget", label: "Budget" },
  projects: { href: "#/tasks", label: "Tasks" },
};

/** Activities (D-064 M5): shared tasks, habits, goals and projects by whose they are, with progress. */
export function Activities({ data, partnerName, currency, busy, run }: { data: TogetherOverview; partnerName: string; currency: string; busy: boolean; run: Run }) {
  const [tab, setTab] = useState<ActivityTab>("tasks");
  const [view, setView] = useState<ActivityView>("all");
  const unread = useUnread();
  const { list, progress } = activities(data.shared, tab, view);
  const views: [ActivityView, string][] = [
    ["all", "Everything"],
    ["ours", "Ours"],
    ["mine", "Mine"],
    ["partner", partnerName],
  ];
  const pct = progress.of ? Math.round((100 * progress.value) / progress.of) : 0;
  const tabLabel = ACTIVITY_TABS.find((t) => t.id === tab)!.label;
  return (
    <div>
      <div role="tablist" aria-label="Kind" className="flex gap-1 overflow-x-auto">
        {ACTIVITY_TABS.map((t) => {
          const n = activities(data.shared, t.id, view).list.length;
          return (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`shrink-0 rounded-t-md border-2 border-b-0 px-3.5 py-2 text-sm font-bold ${tab === t.id ? "border-edge bg-panel" : "border-transparent text-muted hover:text-ink"}`}
            >
              {t.label} <span className="font-mono text-xs font-normal text-muted">{n}</span>
            </button>
          );
        })}
      </div>
      <section role="tabpanel" aria-label={tabLabel} className="rounded-lg rounded-tl-none border-2 border-edge bg-panel p-4 md:p-5">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <div role="radiogroup" aria-label="Whose" className="flex flex-wrap gap-1">
            {views.map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={view === v}
                onClick={() => setView(v)}
                className={`min-h-8 rounded-full border-2 px-3 text-xs font-bold ${view === v ? "border-edge bg-accent text-accent-ink" : "border-line text-muted hover:border-edge"}`}
              >
                {label}
              </button>
            ))}
          </div>
          {progress.of > 0 && tab !== "habits" && (
            <div className="flex min-w-48 flex-1 items-center gap-2 text-xs md:ml-auto md:max-w-80">
              <div role="progressbar" aria-label={`${tabLabel} progress`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-2.5 flex-1 overflow-hidden rounded-full border-2 border-edge bg-sunken">
                <div className="h-full bg-mint" style={{ width: `${pct}%` }} />
              </div>
              <span className="whitespace-nowrap font-mono text-muted">
                {tab === "goals" ? `${formatMoney(progress.value, currency)} of ${formatMoney(progress.of, currency)}` : `${progress.value} of ${progress.of} done`}
              </span>
            </div>
          )}
        </div>
        {list.length === 0 ? (
          <Empty title={`No ${tabLabel.toLowerCase()} here`} action={<a className="text-sm text-link underline" href={MAKE[tab].href}>Open {MAKE[tab].label}</a>}>
            Share one from {MAKE[tab].label} as Visible or Together and it shows here for you and {partnerName}.
          </Empty>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {list.map((s) => (
              <SharedRow
                key={`${s.kind}:${s.item_id}`}
                s={s}
                me={data.me}
                partner={data.partner}
                partnerName={partnerName}
                currency={currency}
                owner={s.level === "together" ? "Ours" : s.mine ? "Mine" : partnerName}
                busy={busy}
                run={run}
                unread={unreadFor(unread, threadOf(s.kind, s.item_id))}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
