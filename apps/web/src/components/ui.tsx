import type { ReactNode } from "react";

// Shared components (brutal notebook, D-060): rounded stickers with a heavy ink
// outline and a block shadow, caps titles, pill buttons, mint pills. Every screen builds on these.

export type Tone = "ok" | "warn" | "bad" | "idle" | "accent";

const toneText: Record<Tone, string> = {
  ok: "text-ok",
  warn: "text-warn",
  bad: "text-bad",
  idle: "text-muted",
  accent: "text-link",
};

const toneDot: Record<Tone, string> = { ok: "bg-ok", warn: "bg-warn", bad: "bg-bad", idle: "bg-muted", accent: "bg-accent" };

/** Compact status pill: a dot, a label, and a value. */
export function StatusChip({ tone, label, value, title }: { tone: Tone; label: string; value: string; title?: string }) {
  return (
    <span title={title} className="inline-flex items-center gap-1.5 rounded-full border-2 border-edge bg-panel px-2.5 py-1 text-xs leading-none">
      <span aria-hidden className={`size-2 rounded-full border border-edge ${toneDot[tone]}`} />
      <span className="first-letter:uppercase">{label}</span>
      <span className={`font-bold ${toneText[tone]}`}>{value}</span>
    </span>
  );
}

/**
 * Sticker with a caps title. A title like `"habits · 2/5 today"` renders as
 * "HABITS" with the count beside it.
 */
export function Panel({
  title,
  actions,
  children,
  className = "",
  raised = false,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** The deeper block shadow: only for the few panels a screen leads with. */
  raised?: boolean;
}) {
  const [head, ...rest] = title.split(" · ");
  return (
    <section className={`card ${raised ? "raised" : ""} ${className}`}>
      <header className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2 px-[var(--pad-card)] pt-3.5">
        <h2 className="label flex min-w-[min(100%,10rem)] flex-1 items-baseline gap-2 !text-xs">
          <span className="truncate">{head}</span>
          {rest.length > 0 && <span className="truncate font-sans text-xs font-medium tracking-normal text-muted normal-case">{rest.join(" · ")}</span>}
        </h2>
        {actions}
      </header>
      <div className="px-[var(--pad-card)] pt-2.5 pb-[var(--pad-card)]">{children}</div>
    </section>
  );
}

/** Pill button with an ink outline. Labels render in sentence case (the source strings stay as written). */
export function Button({
  children,
  variant = "default",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "primary" | "danger" | "ghost" }) {
  const styles = {
    default: "edge bg-panel text-ink hover:bg-sunken disabled:opacity-50",
    // The cover yellow on its block; disabled reads as an empty outline, not a faded yellow.
    primary: "edge hard bg-accent text-accent-ink disabled:border-line disabled:bg-transparent disabled:text-muted disabled:shadow-none",
    danger: "edge bg-panel text-bad hover:bg-sunken disabled:opacity-50",
    ghost: "border-[2.5px] border-transparent bg-transparent text-muted hover:bg-sunken hover:text-ink disabled:opacity-50",
  }[variant];
  return (
    <button
      type="button"
      {...props}
      className={`press inline-flex min-h-9 items-center justify-center gap-2 rounded-full px-4 font-display text-[13px] font-bold disabled:cursor-not-allowed ${styles} ${props.className ?? ""}`}
    >
      <span className="inline-flex items-center gap-2 first-letter:uppercase">{children}</span>
    </button>
  );
}

export function StageTag({ stage }: { stage: "ready" | "preview" | "planned" }) {
  const tone = { ready: "text-ok", preview: "text-link", planned: "text-muted" }[stage];
  return <span className={`font-display text-[10px] font-extrabold tracking-[0.1em] uppercase ${tone}`}>{stage}</span>;
}

/** An honest empty state: what this place is for and the one next step. */
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border-[2.5px] border-dashed border-edge/50 bg-band/60 px-4 py-5">
      <p className="font-display text-base font-extrabold tracking-[-0.02em]">{title}</p>
      {children && <p className="max-w-prose text-sm text-muted">{children}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

/** Shared text input / select / textarea styling. */
export const inputClass =
  "min-h-10 rounded-md border-2 border-edge bg-panel px-3 text-[15px] text-ink placeholder:text-muted hover:bg-sunken/40 focus:outline-none focus:shadow-[3px_3px_0_0_var(--edge)] disabled:opacity-60";

const PRIORITY_FILL = { low: "bg-panel", medium: "bg-accent text-accent-ink", high: "bg-pink text-[#111111]" } as const;

/** Priority as a small labelled sticker (replaces the !, !!, !!! marks). */
export function PriorityTag({ priority }: { priority: "none" | "low" | "medium" | "high" }) {
  if (priority === "none") return null;
  return (
    <span title={`${priority} priority`} className={`inline-flex items-center rounded-full border-[1.5px] border-edge px-1.5 font-display text-[10px] leading-4 font-extrabold tracking-[0.04em] uppercase ${PRIORITY_FILL[priority]}`}>
      {priority === "medium" ? "Med" : priority}
    </span>
  );
}

/** The logo tile and name (D-060): header, sign-in, join and loading screens. */
export function Wordmark() {
  return (
    <>
      <span aria-hidden className="grid size-9 place-items-center rounded-md border-[2.5px] border-edge bg-pink shadow-[3px_3px_0_0_var(--block)] transition-transform group-hover:-translate-x-px group-hover:-translate-y-px">
        <span className="grid size-4 place-items-center rounded-[3px] border-2 border-[#111111]">
          <span className="size-1.5 rounded-[1px] bg-[#111111]" />
        </span>
      </span>
      <span className="font-display text-[15px] font-black tracking-[-0.01em] uppercase">Directory</span>
    </>
  );
}
