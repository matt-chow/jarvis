import { Icon } from "../components/icons";
import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import type { ModuleProps } from "../App";
import { CategoryChips, CategoryManager, CategoryOptions, CategoryPicker } from "../components/Categories";
import { LinkedSection } from "../components/LinkedSection";
import { useCategories, type CategoriesState } from "../hooks/useCategories";
import { NO_CATEGORY, groupByCategory, matchesCategory, taskCategories, type Category } from "../lib/categories";
import { Button, Panel, PriorityTag, inputClass } from "../components/ui";
import { ShareControl } from "../components/ShareControl";
import { LevelSelect } from "../components/LevelSelect";
import { describeError } from "../hooks/useCachedList";
import { useHashParam } from "../hooks/useHashParam";
import { reportIfUnauthorized } from "../hooks/useSession";
import { useTasks, type TasksState } from "../hooks/useTasks";
import { useBlocks } from "../hooks/useBlocks";
import { allocationLabel, allocations, atRisk, type Allocation } from "../lib/planner";
import { REPEAT_LABELS, type Repeat } from "../lib/calendar";
import { api, type Level } from "../lib/api";
import { categoryLevel } from "../lib/together";
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  dueInfo,
  formatMinutes,
  isOpen,
  localDate,
  parseEstimate,
  RECENT_CLOSED_SHOWN,
  taskTree,
  type PlanProposal,
  type Task,
  type TaskFilter,
  type TaskNode,
  type TaskPriority,
  type TaskStatus,
} from "../lib/tasks";

// Restyled in the D-050 pass (no separate Paper design): shared tokens and components, sentence case.

const FILTERS: { id: TaskFilter; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "closed", label: "Done" },
  { id: "all", label: "All" },
];

const DUE_TONE = { overdue: "text-bad", today: "text-link", soon: "text-ink", later: "text-muted" } as const;
const small = "min-h-7 px-2 text-[10px]";
type Side = "task" | "draft" | "categories";
export function Tasks({ online }: ModuleProps) {
  const state = useTasks(online);
  // Work sessions, for estimated vs scheduled time (D-047).
  const { blocks } = useBlocks(online);
  const allocs = useMemo(() => allocations(state.tasks ?? [], blocks ?? []), [state.tasks, blocks]);
  const cats = useCategories(online);
  const [filter, setFilter] = useState<TaskFilter>("open");
  const [category, setCategory] = useState("");
  const [grouped, setGrouped] = useState(false);
  const [managing, setManaging] = useState(false);
  const [selected, setSelected] = useState<string>();
  // The open new-task editor; `key` resets it when Create is pressed again.
  const [draft, setDraft] = useState<{ title: string; key: number }>();
  // Side panels, most recently clicked first.
  const [stack, setStack] = useState<Side[]>([]);
  const raise = (s: Side) => setStack((st) => [s, ...st.filter((x) => x !== s)]);
  const openTask = (id: string) => {
    setSelected(id);
    raise("task");
  };
  const today = localDate();
  const categoryIds = useMemo(() => {
    const m = new Map<string, Category[]>();
    for (const c of cats.categories ?? []) for (const t of c.task_ids) m.set(t, [...(m.get(t) ?? []), c]);
    return m;
  }, [cats.categories]);
  const categoriesOf = (taskId: string) => categoryIds.get(taskId) ?? [];
  const tree = useMemo(
    () =>
      taskTree(state.tasks ?? [], filter).filter(
        ({ task }) =>
          matchesCategory(
            category,
            (categoryIds.get(task.id) ?? []).map((c) => c.id),
            cats.categories,
          ),
      ),
    [state.tasks, filter, category, categoryIds, cats.categories],
  );
  const groups = useMemo(
    () => (grouped ? groupByCategory(tree, cats.categories, (n) => (categoryIds.get(n.task.id) ?? []).map((c) => c.id)) : [{ category: undefined, items: tree }]),
    [grouped, tree, cats.categories, categoryIds],
  );
  const selectedNode = useMemo(() => taskTree(state.tasks ?? [], "all").find((n) => n.task.id === selected), [state.tasks, selected]);
  // Edits work offline: they apply locally and sync later (useTasks / D-017).
  const readOnly = !state.tasks;
  const offline = state.stale || !online;

  // Deep link (#/tasks?task=…): open that task (or a subtask's parent).
  const deepTask = useHashParam("task");
  useEffect(() => {
    if (!deepTask || !state.tasks) return;
    const t = state.tasks.find((x) => x.id === deepTask);
    if (!t) return;
    setFilter("all");
    setSelected(t.parent_id ?? t.id);
    raise("task");
  }, [deepTask, state.tasks]);

  // Drop the selection if the task disappears (deleted elsewhere).
  useEffect(() => {
    if (selected && state.tasks && !state.tasks.some((t) => t.id === selected)) setSelected(undefined);
  }, [selected, state.tasks]);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="flex min-w-0 flex-col gap-5">
      <Panel title="new task">
        {offline && state.tasks && (
          <p className="mb-3 rounded-lg border-2 border-dashed border-edge bg-band px-3.5 py-2.5 text-sm">
            Offline: changes are saved on this device and sync when you reconnect.
          </p>
        )}
        <QuickCreate
          disabled={readOnly}
          onCreate={(title) => {
            setDraft({ title, key: Date.now() });
            raise("draft");
          }}
        />
        {state.error && !offline && (
          <p role="alert" className="mt-3 text-sm text-bad">
            {state.error}
          </p>
        )}
      </Panel>

      <Panel
        title="filter"
        actions={
          <div role="tablist" aria-label="Filter" className="flex gap-1">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                role="tab"
                aria-selected={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={`press min-h-8 rounded-full border-2 px-3 font-display text-[11px] font-extrabold tracking-[0.06em] uppercase ${
                  filter === f.id ? "border-edge bg-ink text-canvas" : "border-transparent text-muted hover:border-edge hover:text-ink"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-w-[14rem] flex-1 items-center gap-2">
            <span className="label shrink-0">category</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="Category filter"
              className={`${inputClass} min-w-0 flex-1`}
            >
              <option value="">All categories</option>
              <option value={NO_CATEGORY}>No category</option>
              <CategoryOptions categories={cats.categories} />
            </select>
          </label>
          <Button className={small} aria-pressed={grouped} onClick={() => setGrouped(!grouped)}>
            {grouped ? "Ungroup" : "Group"}
          </Button>
          <Button className={small} aria-pressed={managing} onClick={() => {
              // Open, or bring to the top; close only when it's already on top.
              const close = managing && stack[0] === "categories";
              setManaging(!close);
              if (!close) raise("categories");
            }}>
            Categories
          </Button>
        </div>
      </Panel>

      <Panel title={`tasks${state.tasks ? ` · ${(state.tasks ?? []).filter((t) => !t.parent_id && isOpen(t)).length} open` : ""}`}>
        {state.loading && !state.tasks ? (
          <p className="mt-4 text-sm text-muted">Loading tasks…</p>
        ) : !state.tasks ? (
          <div className="mt-4 text-sm">
            <p className="text-muted">Tasks couldn't be loaded.</p>
            <Button className={`${small} mt-2`} onClick={state.reload}>
              Try again
            </Button>
          </div>
        ) : tree.length === 0 ? (
          <p className="mt-4 text-sm text-muted">
            {filter === "open" ? "Nothing open. Add a task above." : filter === "closed" ? "No completed tasks yet." : "No tasks yet."}
          </p>
        ) : (
          groups.map((g) => (
            <div key={g.category?.id ?? "rest"}>
              {grouped && (
                <p className="label mt-4 flex items-center gap-1.5">
                  {g.category ? <CategoryChips categories={[g.category]} /> : "no category"}
                  <span className="text-muted">· {g.items.length}</span>
                </p>
              )}
              <ul className="-mx-2 mt-3 flex flex-col">
                {g.items.map((node) => (
                  <TaskRow
                    key={node.task.id}
                    node={node}
                    today={today}
                    selected={node.task.id === selected}
                    readOnly={readOnly}
                    categories={grouped ? [] : categoriesOf(node.task.id)}
                    onSelect={() => (node.task.id === selected ? setSelected(undefined) : openTask(node.task.id))}
                    onToggle={() => void state.update(node.task.id, { status: isOpen(node.task) ? "done" : "todo" })}
                  />
                ))}
              </ul>
            </div>
          ))
        )}
        {filter !== "open" && (state.tasks ?? []).filter((t) => !isOpen(t)).length >= RECENT_CLOSED_SHOWN && (
          <p className="mt-3 text-xs text-muted">Showing the {RECENT_CLOSED_SHOWN} most recently completed tasks. Older ones are in your data export.</p>
        )}
      </Panel>
      </div>

      {/* Open side panels stack; CSS order puts the last one clicked on top without remounting (drafts keep their fields). */}
      <div className="flex min-w-0 flex-col gap-5">
        {draft && (
          <div style={{ order: stack.indexOf("draft") }}>
            <NewTaskPanel key={draft.key} title={draft.title} state={state} cats={cats} onDone={() => setDraft(undefined)} />
          </div>
        )}
        {managing && (
          <div style={{ order: stack.indexOf("categories") }}>
            <Panel
              title="categories"
              actions={
                <Button onClick={() => setManaging(false)} className={small} aria-label="Close categories">
                  Close
                </Button>
              }
            >
              <CategoryManager state={cats} disabled={!cats.categories} />
            </Panel>
          </div>
        )}
        {selectedNode && (
          <div style={{ order: stack.indexOf("task") }}>
            <TaskDetail
              key={selectedNode.task.id}
              node={selectedNode}
              state={state}
              allocation={allocs.get(selectedNode.task.id)}
              cats={cats}
              readOnly={readOnly}
              onClose={() => setSelected(undefined)}
            />
          </div>
        )}
        {!selectedNode && !draft && !managing && (
          <PlanPanel
            online={online}
            today={today}
            tasks={state.tasks}
            onSelect={(id) => {
              const t = state.tasks?.find((x) => x.id === id);
              setFilter("open");
              openTask(t?.parent_id ?? id);
            }}
          />
        )}
      </div>
    </div>
  );
}

/**
 * The deterministic planner (D-041): what to do today, or what fits in the
 * time available, with the reasons for each pick. It only proposes.
 */
function PlanPanel(props: {
  online: boolean;
  today: string;
  tasks: Task[] | undefined;
  onSelect: (id: string) => void;
}) {
  const { online, today, tasks, onSelect } = props;
  const [minutes, setMinutes] = useState("");
  const [plan, setPlan] = useState<PlanProposal>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const budget = minutes.trim() === "" ? undefined : Number(minutes);
  const invalid = budget !== undefined && !(Number.isInteger(budget) && budget >= 1 && budget <= 960);

  const run = async (e?: FormEvent) => {
    e?.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError(undefined);
    try {
      setPlan(await api.planTasks(today, budget));
    } catch (err) {
      reportIfUnauthorized(err);
      setError(describeError(err, "plan"));
    } finally {
      setBusy(false);
    }
  };

  // Keep a shown plan current as tasks change.
  const shown = plan !== undefined;
  useEffect(() => {
    if (shown && online) void run();
  }, [tasks]);

  return (
    <Panel title="plan">
      <form onSubmit={run} className="flex items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="label">minutes free (optional)</span>
          <input
            value={minutes}
            inputMode="numeric"
            placeholder="e.g. 45"
            onChange={(e) => setMinutes(e.target.value)}
            aria-invalid={invalid}
            className={inputClass}
          />
        </label>
        <Button type="submit" disabled={!online || busy || invalid}>
          {busy ? "Planning…" : budget ? "Suggest" : "Priorities"}
        </Button>
      </form>
      {invalid && <p className="mt-2 text-sm text-bad">Enter whole minutes from 1 to 960.</p>}
      {!online && <p className="mt-3 text-sm text-muted">Planning needs a connection.</p>}
      {error && (
        <p role="alert" className="mt-3 text-sm text-bad">
          {error}
        </p>
      )}
      {!plan && !error && online && (
        <p className="mt-3 text-sm text-muted">
          Ranks open tasks by deadline, priority, progress, and subtasks. Nothing is changed.
        </p>
      )}
      {plan && plan.picks.length === 0 && (
        <p className="mt-3 text-sm text-muted">
          {plan.minutes && plan.too_long > 0
            ? `Nothing open fits in ${formatMinutes(plan.minutes)}.`
            : plan.blocked > 0
              ? "Only tasks waiting on their subtasks are open."
              : "Nothing open."}
        </p>
      )}
      {plan && plan.picks.length > 0 && (
        <>
          <ol className="mt-3 flex flex-col gap-2">
            {plan.picks.map((pick, i) => (
              <li key={pick.task_id}>
                <button
                  type="button"
                  onClick={() => onSelect(pick.task_id)}
                  className="w-full rounded-sm px-2 py-1 text-left hover:bg-sunken/60"
                >
                  <span className="text-sm">
                    {i + 1}. {pick.title}
                  </span>
                  <span className="block text-xs text-muted">
                    {[
                      pick.estimated ? formatMinutes(pick.minutes) : `~${formatMinutes(pick.minutes)} (no estimate)`,
                      ...pick.factors.map((f) => f.reason),
                    ].join(" · ")}
                    {" · "}
                    {pick.score} pts
                  </span>
                </button>
              </li>
            ))}
          </ol>
          {plan.minutes && (
            <p className="mt-2 text-xs text-muted">
              {formatMinutes(plan.total_minutes)} of {formatMinutes(plan.minutes)} planned
              {plan.too_long > 0 ? ` · ${plan.too_long} longer task${plan.too_long === 1 ? "" : "s"} left out` : ""}.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}

/** Opens the new-task editor, prefilled with the typed title. */
function QuickCreate({ disabled, onCreate }: { disabled: boolean; onCreate: (title: string) => void }) {
  const [title, setTitle] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onCreate(title);
    setTitle("");
  };
  return (
    <form onSubmit={submit} className="flex gap-2">
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Add a task…"
        aria-label="New task"
        maxLength={200}
        disabled={disabled}
        className={`${inputClass} min-w-0 flex-1`}
      />
      <Button type="submit" variant="primary" disabled={disabled}>
        Create
      </Button>
    </form>
  );
}

/** The task editor for a task that doesn't exist yet: nothing is saved until Add. */
function NewTaskPanel(props: { title: string; state: TasksState; cats: CategoriesState; onDone: () => void }) {
  const { state, cats, onDone } = props;
  const [title, setTitle] = useState(props.title);
  const [priority, setPriority] = useState<TaskPriority>("none");
  const [due, setDue] = useState("");
  const [estimate, setEstimate] = useState("");
  const estimateValue = parseEstimate(estimate);
  const [repeat, setRepeat] = useState<Repeat>("none");
  const [notes, setNotes] = useState("");
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [level, setLevel] = useState<Level | "">("");
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (busy || !title.trim() || estimateValue === undefined) return;
    setBusy(true);
    const created = await state.create({
      title,
      priority,
      notes,
      due_date: due || null,
      estimate_minutes: estimateValue,
      repeat: due ? repeat : "none",
      visibility: level || categoryLevel(categoryIds, cats.categories),
    });
    if (created && categoryIds.length) await cats.setTask(created.id, categoryIds);
    setBusy(false);
    if (created) onDone();
  };
  // Enter in the title or estimate adds; the editor can't be a form (see below).
  const addOnEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void add();
  };

  return (
    <Panel
      title="new task"
      actions={
        <Button onClick={onDone} className={small} aria-label="Cancel new task">
          Cancel
        </Button>
      }
    >
      {/* A div, not a form: CategoryPicker has its own form inside. */}
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="label">title</span>
          <input value={title} maxLength={200} autoFocus onChange={(e) => setTitle(e.target.value)} onKeyDown={addOnEnter} className={inputClass} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className="label">priority</span>
            <select value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)} className={inputClass}>
              {Object.entries(PRIORITY_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">due date</span>
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={`${inputClass} min-w-0`} />
          </label>
        </div>
        <label className="flex flex-col gap-1">
          <span className="label">estimate (minutes)</span>
          <input
            value={estimate}
            inputMode="numeric"
            placeholder="e.g. 30"
            onChange={(e) => setEstimate(e.target.value)}
            onKeyDown={addOnEnter}
            aria-invalid={estimateValue === undefined}
            className={inputClass}
          />
          {estimateValue === undefined && <span className="text-xs text-bad">Whole minutes from 1 to 1440, or empty.</span>}
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">repeat</span>
          <select value={due ? repeat : "none"} disabled={!due} onChange={(e) => setRepeat(e.target.value as Repeat)} className={inputClass}>
            {(Object.keys(REPEAT_LABELS) as Repeat[]).map((r) => (
              <option key={r} value={r}>
                {REPEAT_LABELS[r]}
              </option>
            ))}
          </select>
          {!due && <span className="text-xs text-muted">Set a due date to make it repeat.</span>}
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">who sees it</span>
          <LevelSelect value={level} onChange={setLevel} label="Who sees it" className={inputClass} defaultLabel="Default for its category or Tasks" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label">notes</span>
          <textarea
            value={notes}
            maxLength={10000}
            rows={4}
            onChange={(e) => setNotes(e.target.value)}
            className={`${inputClass} resize-y py-2 leading-relaxed`}
          />
        </label>
        <CategoryPicker state={cats} selected={categoryIds} disabled={!cats.categories} onChange={setCategoryIds} />
        <div className="flex justify-end border-t border-line pt-3">
          <Button variant="primary" aria-label="Add task" onClick={() => void add()} disabled={busy || !title.trim() || estimateValue === undefined}>
            Add
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function Check({ task, disabled, onToggle }: { task: Task; disabled: boolean; onToggle: () => void }) {
  const done = !isOpen(task);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={`${done ? "Reopen" : "Complete"} “${task.title}”`}
      disabled={disabled}
      onClick={onToggle}
      className={`relative grid size-5 shrink-0 place-items-center rounded-[5px] border-2 text-[11px] after:absolute after:-inset-3 after:content-[''] leading-none transition ${
        done ? "border-edge bg-mint text-[#111111]" : "border-edge bg-panel hover:bg-accent"
      } disabled:opacity-50`}
    >
      {done && <Icon name="check" size={13} />}
    </button>
  );
}

function TaskRow(props: {
  node: TaskNode;
  today: string;
  selected: boolean;
  readOnly: boolean;
  categories: Category[];
  onSelect: () => void;
  onToggle: () => void;
}) {
  const { task, subtasks } = props.node;
  const due = isOpen(task) ? dueInfo(task.due_date, props.today) : undefined;
  const subDone = subtasks.filter((s) => !isOpen(s)).length;
  return (
    <li className={`flex items-start gap-3 rounded-sm px-2 py-2 ${props.selected ? "bg-sunken" : "hover:bg-sunken/50"}`}>
      <span className="pt-0.5">
        <Check task={task} disabled={props.readOnly} onToggle={props.onToggle} />
      </span>
      <button type="button" onClick={props.onSelect} aria-expanded={props.selected} className="min-w-0 flex-1 text-left">
        <span className={`block truncate text-sm ${isOpen(task) ? "" : "text-muted line-through"}`}>{task.title}</span>
        <span className="flex flex-wrap gap-x-3 font-mono text-[11px] text-muted">
          <CategoryChips categories={props.categories} />
          {task.status === "in_progress" && <span className="text-link">in progress</span>}
          {due && <span className={DUE_TONE[due.tone]}>{due.label}</span>}
          <PriorityTag priority={task.priority} />
          {subtasks.length > 0 && (
            <span>
              {subDone}/{subtasks.length} subtasks
            </span>
          )}
          {task.notes && <span title="Has notes">¶</span>}
        </span>
      </button>
    </li>
  );
}

function TaskDetail(props: {
  node: TaskNode;
  state: TasksState;
  allocation?: Allocation;
  cats: CategoriesState;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { node, state, readOnly, onClose } = props;
  const { task, subtasks } = node;
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes);
  const [subtask, setSubtask] = useState("");
  const [estimate, setEstimate] = useState(task.estimate_minutes ? String(task.estimate_minutes) : "");
  const estimateValue = parseEstimate(estimate);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const saveTitle = () => {
    if (title.trim() && title.trim() !== task.title) void state.update(task.id, { title });
    else setTitle(task.title);
  };
  const saveEstimate = () => {
    if (estimateValue === undefined) return;
    if (estimateValue !== (task.estimate_minutes ?? null)) void state.update(task.id, { estimate_minutes: estimateValue });
  };
  const saveNotes = () => {
    if (notes !== task.notes) void state.update(task.id, { notes });
  };
  const addSubtask = async (e: FormEvent) => {
    e.preventDefault();
    if (!subtask.trim()) return;
    if (await state.create({ title: subtask, parent_id: task.id })) setSubtask("");
  };

  return (
    <Panel
      title="task"
      actions={
        <Button onClick={onClose} className={small} aria-label="Close task details">
          Close
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="label">title</span>
          <input
            value={title}
            disabled={readOnly}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={saveTitle}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            className={inputClass}
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className="label">status</span>
            <select
              value={task.status}
              disabled={readOnly}
              onChange={(e) => void state.update(task.id, { status: e.target.value as TaskStatus })}
              className={inputClass}
            >
              {Object.entries(STATUS_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">priority</span>
            <select
              value={task.priority}
              disabled={readOnly}
              onChange={(e) => void state.update(task.id, { priority: e.target.value as TaskPriority })}
              className={inputClass}
            >
              {Object.entries(PRIORITY_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="flex flex-col gap-1">
          <span className="label">due date</span>
          <span className="flex gap-2">
            <input
              type="date"
              value={task.due_date ?? ""}
              disabled={readOnly}
              onChange={(e) => void state.update(task.id, { due_date: e.target.value || null })}
              className={`${inputClass} min-w-0 flex-1`}
            />
            {task.due_date && (
              <Button className={small} disabled={readOnly} onClick={() => void state.update(task.id, { due_date: null })}>
                Clear
              </Button>
            )}
          </span>
        </label>

        <label className="flex flex-col gap-1">
          <span className="label">estimate (minutes)</span>
          <input
            value={estimate}
            disabled={readOnly}
            inputMode="numeric"
            placeholder="e.g. 30"
            onChange={(e) => setEstimate(e.target.value)}
            onBlur={saveEstimate}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            aria-invalid={estimateValue === undefined}
            className={inputClass}
          />
          {estimateValue === undefined && <span className="text-xs text-bad">Whole minutes from 1 to 1440, or empty.</span>}
        </label>

        {/* Time planning (D-047): sessions live on the calendar. */}
        <div className="flex flex-col gap-1 rounded-lg border-2 border-edge px-3 py-2">
          <span className="label">scheduled time</span>
          <span className={`text-sm ${atRisk(task, props.allocation) ? "text-warn" : ""}`}>
            {props.allocation ? allocationLabel(props.allocation) : "No sessions yet"}
            {props.allocation?.actual ? ` · ${formatMinutes(props.allocation.actual)} worked` : ""}
          </span>
          {atRisk(task, props.allocation) && <span className="text-xs text-warn">Not enough time is scheduled before it's due.</span>}
          {isOpen(task) && !task.parent_id && (
            <a href={`#/calendar?view=week${task.due_date ? `&date=${task.due_date}` : ""}`} className="text-xs text-link underline-offset-2 hover:underline">
              Plan time on the calendar
            </a>
          )}
        </div>

        {!task.parent_id && (
          <label className="flex flex-col gap-1">
            <span className="label">repeat</span>
            <select
              value={task.repeat ?? "none"}
              disabled={readOnly || (!task.due_date && (task.repeat ?? "none") === "none")}
              onChange={(e) => void state.update(task.id, { repeat: e.target.value as Repeat })}
              aria-describedby={`repeat-help-${task.id}`}
              className={inputClass}
            >
              {(Object.keys(REPEAT_LABELS) as Repeat[]).map((r) => (
                <option key={r} value={r}>
                  {REPEAT_LABELS[r]}
                </option>
              ))}
            </select>
            <span id={`repeat-help-${task.id}`} className="text-xs text-muted">
              {task.due_date
                ? "Completing it adds the next one, due on the next date. Cancelling skips to the next."
                : "Set a due date to make it repeat."}
            </span>
          </label>
        )}

        <label className="flex flex-col gap-1">
          <span className="label">notes</span>
          <textarea
            value={notes}
            disabled={readOnly}
            maxLength={10000}
            rows={4}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={saveNotes}
            className={`${inputClass} resize-y py-2 leading-relaxed`}
          />
        </label>

        <CategoryPicker
          state={props.cats}
          selected={taskCategories(props.cats.categories, task.id).map((c) => c.id)}
          disabled={readOnly}
          onChange={(ids) => void props.cats.setTask(task.id, ids)}
        />

        <LinkedSection entity={{ kind: "task", id: task.id }} disabled={readOnly} />

        {!task.parent_id && (
          <div>
            <p className="label mb-1">subtasks</p>
            {subtasks.length > 0 && (
              <ul className="mb-2 flex flex-col gap-1">
                {subtasks.map((s) => (
                  <li key={s.id} className="flex items-center gap-2">
                    <Check
                      task={s}
                      disabled={readOnly}
                      onToggle={() => void state.update(s.id, { status: isOpen(s) ? "done" : "todo" })}
                    />
                    <span className={`min-w-0 flex-1 truncate text-sm ${isOpen(s) ? "" : "text-muted line-through"}`}>{s.title}</span>
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => void state.remove(s.id)}
                      aria-label={`Delete subtask “${s.title}”`}
                      className="font-mono text-xs text-muted hover:text-bad disabled:opacity-50"
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <form onSubmit={(e) => void addSubtask(e)} className="flex gap-2">
              <input
                value={subtask}
                disabled={readOnly}
                maxLength={200}
                onChange={(e) => setSubtask(e.target.value)}
                placeholder="Add a subtask…"
                aria-label="New subtask"
                className={`${inputClass} min-w-0 flex-1`}
              />
              <Button type="submit" className={small} disabled={readOnly || !subtask.trim()}>
                Add
              </Button>
            </form>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-line pt-3">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] text-muted">created {new Date(task.created_at).toLocaleDateString()}</span>
            {!task.parent_id && <ShareControl kind="task" id={task.id} />}
          </span>
          {confirmDelete ? (
            <span className="flex gap-1.5">
              <Button className={small} onClick={() => setConfirmDelete(false)}>
                Keep
              </Button>
              <Button variant="danger" className={small} onClick={() => void state.remove(task.id)}>
                Confirm delete
              </Button>
            </span>
          ) : (
            <Button variant="danger" className={small} disabled={readOnly} onClick={() => setConfirmDelete(true)}>
              Delete
            </Button>
          )}
        </div>
      </div>
    </Panel>
  );
}
