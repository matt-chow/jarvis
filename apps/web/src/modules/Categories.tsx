import { useEffect, useMemo, useState } from "react";
import type { ModuleProps } from "../App";
import { CategoryManager } from "../components/Categories";
import { Button, Panel, PriorityTag } from "../components/ui";
import { useCategories } from "../hooks/useCategories";
import { useHashParam } from "../hooks/useHashParam";
import { useReminders } from "../hooks/useReminders";
import { useTasks } from "../hooks/useTasks";
import { categoryTaskIds, categoryTree, matchesCategory, type CategoryItem } from "../lib/categories";
import { percent, type Progress } from "../lib/projects";
import { dueLabel, isOpen as reminderOpen, isOverdue, type Reminder } from "../lib/reminders";
import { isOpen, localDate, type Task } from "../lib/tasks";

// Replaces the Projects module: a tracker over the shared task and reminder
// categories (D-049, D-061). Built from the existing Panel, progress bar, and rows.

const small = "min-h-7 px-2 text-[10px]";

function ProgressBar({ progress }: { progress: Progress }) {
  const pct = percent(progress);
  return (
    <div className="flex items-center gap-2">
      <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-1.5 flex-1 overflow-hidden rounded-full bg-sunken">
        <div className="h-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-24 text-right font-mono text-[11px] text-muted">
        {progress.done}/{progress.total} done
      </span>
    </div>
  );
}

/** The category's tasks (its subcategories included), cancelled ones left out. */
function tracked(categories: CategoryItem[], id: string, tasks: Task[]): { tasks: Task[]; progress: Progress } {
  const ids = categoryTaskIds(categories, id);
  const mine = tasks.filter((t) => ids.has(t.id) && t.status !== "cancelled");
  return { tasks: mine, progress: { done: mine.filter((t) => t.status === "done").length, total: mine.length, open: mine.filter(isOpen).length } };
}

export function Categories({ online }: ModuleProps) {
  const cats = useCategories(online);
  const { tasks } = useTasks(online);
  const { reminders } = useReminders(online);
  const [selected, setSelected] = useState<string>();
  const offline = cats.stale || !online;
  const tree = categoryTree(cats.categories);
  const current = cats.categories?.find((c) => c.id === selected);

  // Deep link (#/categories?category=…).
  const deep = useHashParam("category");
  useEffect(() => {
    if (deep && cats.categories?.some((c) => c.id === deep)) setSelected(deep);
  }, [deep, cats.categories]);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <Panel title={`categories${cats.categories ? ` · ${cats.categories.length}` : ""}`}>
        {offline && cats.categories && (
          <p className="mb-3 rounded-lg border-2 border-dashed border-edge bg-band px-3.5 py-2.5 text-sm">
            Offline: changes are saved on this device and sync when you reconnect.
          </p>
        )}
        {cats.error && !offline && (
          <p role="alert" className="mb-3 text-sm text-bad">
            {cats.error}
          </p>
        )}
        {cats.loading && !cats.categories ? (
          <p className="text-sm text-muted">Loading categories…</p>
        ) : !cats.categories ? (
          <div className="text-sm">
            <p className="text-muted">Categories couldn't be loaded.</p>
            <Button className={`${small} mt-2`} onClick={cats.reload}>
              Try again
            </Button>
          </div>
        ) : tree.length === 0 ? (
          <p className="text-sm text-muted">No categories yet. Create one to track related tasks and reminders.</p>
        ) : (
          <ul className="-mx-2 flex flex-col gap-0.5">
            {tree.map(({ category: c, depth }) => (
              <li key={c.id} className={depth ? "pl-5" : ""}>
                <button
                  type="button"
                  onClick={() => setSelected(c.id === selected ? undefined : c.id)}
                  aria-expanded={c.id === selected}
                  className={`flex w-full flex-col gap-1.5 rounded-sm px-2 py-2 text-left ${c.id === selected ? "bg-sunken" : "hover:bg-sunken/50"}`}
                >
                  <span className="flex items-center gap-2 truncate text-sm">
                    <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={{ backgroundColor: c.color }} />
                    {c.name}
                  </span>
                  <ProgressBar progress={tracked(cats.categories!, c.id, tasks ?? []).progress} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {current && cats.categories ? (
        <CategoryDetail key={current.id} category={current} categories={cats.categories} tasks={tasks ?? []} reminders={reminders} onClose={() => setSelected(undefined)} />
      ) : (
        <Panel title="manage">
          <CategoryManager state={cats} disabled={!cats.categories} />
        </Panel>
      )}
    </div>
  );
}

function CategoryDetail(props: { category: CategoryItem; categories: CategoryItem[]; tasks: Task[]; reminders?: Reminder[]; onClose: () => void }) {
  const { category, categories } = props;
  const { tasks, progress } = tracked(categories, category.id, props.tasks);
  const open = tasks.filter(isOpen);
  const today = localDate();
  const now = Date.now();
  const rems = useMemo(
    () => (props.reminders ?? []).filter((r) => reminderOpen(r) && matchesCategory(category.id, r.category_ids, categories)),
    [props.reminders, category.id, categories],
  );

  return (
    <Panel
      title={category.name}
      actions={
        <Button onClick={props.onClose} className={small} aria-label="Close category details">
          Close
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <p className="label mb-1">progress</p>
          <ProgressBar progress={progress} />
          <p className="mt-1 font-mono text-[11px] text-muted">{progress.open} open</p>
        </div>
        <div>
          <p className="label mb-1">open tasks · {open.length}</p>
          {open.length === 0 ? (
            <p className="text-sm text-muted">No open tasks. Add this category to a task in Tasks.</p>
          ) : (
            <ul className="divide-y divide-line">
              {open.slice(0, 50).map((t) => (
                <li key={t.id}>
                  <a href={`#/tasks?task=${t.id}`} className="flex items-baseline gap-2 py-1.5 text-sm hover:text-link">
                    <span className="min-w-0 flex-1 truncate">{t.title}</span>
                    {t.due_date && <span className={`shrink-0 font-mono text-[11px] ${t.due_date < today ? "text-bad" : "text-muted"}`}>{t.due_date}</span>}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <p className="label mb-1">reminders{props.reminders ? ` · ${rems.length}` : ""}</p>
          {!props.reminders ? (
            <p className="cursor font-mono text-[11px] text-muted">loading</p>
          ) : rems.length === 0 ? (
            <p className="text-sm text-muted">No open reminders in this category.</p>
          ) : (
            <ul className="divide-y divide-line">
              {rems.slice(0, 20).map((r) => (
                <li key={r.id}>
                  <a href={`#/reminders?reminder=${r.id}`} className="flex items-baseline gap-2 py-1.5 text-sm hover:text-link">
                    <span className="min-w-0 flex-1 truncate">
                      {r.title}
                      {r.priority !== "none" && (
                        <span className="ml-1.5 align-middle">
                          <PriorityTag priority={r.priority} />
                        </span>
                      )}
                    </span>
                    <span className={`shrink-0 font-mono text-[11px] ${isOverdue(r, now, today) ? "text-bad" : "text-muted"}`}>{dueLabel(r, today) ?? "no date"}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Panel>
  );
}
