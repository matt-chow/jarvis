import { useEffect, useRef, useState, type FormEvent } from "react";
import { TASKS_CHANGED_EVENT, useTasks } from "../hooks/useTasks";
import { parseEstimate, PRIORITY_LABELS, type TaskPriority } from "../lib/tasks";
import { Icon } from "./icons";
import { Button, inputClass } from "./ui";
import { LevelSelect } from "./LevelSelect";
import type { Level } from "../lib/api";

/**
 * Global quick capture for tasks (D-047): a header button on every screen,
 * and Alt+N on a keyboard. The task appears at once in Tasks and in the
 * calendar's Unscheduled list; it works offline like any task change.
 */
export function QuickTask({ online }: { online: boolean }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyN") {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal?.();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Quick add task"
        aria-keyshortcuts="Alt+N"
        className="press edge hard inline-flex min-h-9 items-center gap-1.5 rounded-full bg-panel px-3.5 font-display text-[13px] font-extrabold transition-colors hover:bg-sunken"
      >
        <Icon name="plus" size={16} />
        <span className="hidden sm:inline">Task</span>
      </button>
      <dialog
        ref={dialog}
        onClose={() => setOpen(false)}
        aria-label="Quick add task"
        className="m-auto w-[min(28rem,calc(100vw-2rem))] card p-0 text-ink shadow-lift backdrop:bg-black/40"
      >
        {open && <QuickTaskForm online={online} onDone={() => setOpen(false)} />}
      </dialog>
    </>
  );
}

function QuickTaskForm({ online, onDone }: { online: boolean; onDone: () => void }) {
  const tasks = useTasks(online);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [estimate, setEstimate] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("none");
  const [level, setLevel] = useState<Level | "">("");
  const [busy, setBusy] = useState(false);
  const estimateValue = parseEstimate(estimate);
  const invalid = !title.trim() || estimateValue === undefined;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (invalid) return;
    setBusy(true);
    const made = await tasks.create({ title, due_date: due || null, estimate_minutes: estimateValue ?? null, priority, visibility: level || undefined });
    setBusy(false);
    if (!made) return;
    window.dispatchEvent(new Event(TASKS_CHANGED_EVENT));
    onDone();
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 p-5">
      <h2 className="display text-[24px]">Quick task</h2>
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={200}
        required
        autoFocus
        placeholder="What needs doing?"
        aria-label="Task title"
        className={inputClass}
      />
      <div className="grid grid-cols-3 gap-2">
        <label className="flex min-w-0 flex-col gap-1">
          <span className="label">due</span>
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" className={inputClass} />
        </label>
        <label className="flex min-w-0 flex-col gap-1">
          <span className="label">estimate (min)</span>
          <input value={estimate} onChange={(e) => setEstimate(e.target.value)} inputMode="numeric" aria-label="Estimate in minutes" className={inputClass} />
        </label>
        <label className="flex min-w-0 flex-col gap-1">
          <span className="label">priority</span>
          <select value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)} aria-label="Priority" className={inputClass}>
            {(Object.keys(PRIORITY_LABELS) as TaskPriority[]).map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABELS[p]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex min-w-0 flex-col gap-1">
        <span className="label">who sees it</span>
        <LevelSelect value={level} onChange={setLevel} label="Who sees it" className={inputClass} defaultLabel="Default for Tasks" />
      </label>
      {tasks.error && (
        <p role="alert" className="text-sm text-bad">
          {tasks.error}
        </p>
      )}
      <div className="flex gap-1.5">
        <Button type="submit" variant="primary" disabled={invalid || busy}>
          Add task
        </Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}
