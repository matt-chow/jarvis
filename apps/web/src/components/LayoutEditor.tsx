import { useRef, type PointerEvent, type ReactNode } from "react";
import { moveWidget, placeWidget, type Layout } from "../lib/preferences";
import { Icon } from "./icons";
import { Button, Panel } from "./ui";

// Edit layout (D-023, D-050, D-059): drag a widget by its title bar onto
// another to take its place (mouse or touch), or use the buttons, which also
// work from the keyboard. Shared by Home (Mine) and Together.

const small = "min-h-8 px-2.5 text-xs";

export type Meta<W> = readonly { id: W; label: string; summary: string }[];
export type Save<W extends string> = (f: (l: Required<Layout<W>>) => Layout<W>) => void;

/** Move, resize, and hide controls above one widget while editing. */
export function Controls<W extends string>({ id, meta, layout, save, children }: { id: W; meta: Meta<W>; layout: Required<Layout<W>>; save: Save<W>; children: ReactNode }) {
  const label = meta.find((w) => w.id === id)!.label;
  const i = layout.widgets.indexOf(id);
  const isWide = layout.wide.includes(id);
  const drag = useDrag((target) => save((l) => ({ ...l, widgets: placeWidget(l.widgets, id, target as W) })));
  return (
    <div data-widget={id} className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <span {...drag} title={`Drag to move ${label}`} className="flex min-h-8 flex-1 cursor-grab touch-none items-center gap-1.5 select-none active:cursor-grabbing">
          <Icon name="grip" size={16} aria-hidden />
          <span className="label">{label}</span>
        </span>
        <Button className={small} aria-label={`Move ${label} up`} disabled={i === 0} onClick={() => save((l) => ({ ...l, widgets: moveWidget(l.widgets, id, -1) }))}>
          <Icon name="arrowUp" size={14} />
        </Button>
        <Button className={small} aria-label={`Move ${label} down`} disabled={i === layout.widgets.length - 1} onClick={() => save((l) => ({ ...l, widgets: moveWidget(l.widgets, id, 1) }))}>
          <Icon name="arrowDown" size={14} />
        </Button>
        <span className="hidden lg:contents">
          <Button className={small} aria-label={`${label} full width`} aria-pressed={isWide} onClick={() => save((l) => ({ ...l, wide: isWide ? l.wide.filter((w) => w !== id) : [...l.wide, id] }))}>
            Full width
          </Button>
        </span>
        <Button className={small} aria-label={`Hide ${label}`} onClick={() => save((l) => ({ widgets: l.widgets.filter((w) => w !== id), wide: l.wide.filter((w) => w !== id) }))}>
          Hide
        </Button>
      </div>
      {children}
    </div>
  );
}

/** The "add" row and reset button for one dashboard. */
export function LayoutPanel<W extends string>({ meta, layout, save, reset }: { meta: Meta<W>; layout: Required<Layout<W>>; save: Save<W>; reset: () => void }) {
  const hidden = meta.filter((w) => !layout.widgets.includes(w.id));
  return (
    <Panel title="Edit layout">
      <p className="text-sm text-muted">Reorder, resize, or hide sections below. Your layout is saved to your account and follows you to other devices; your partner keeps their own.</p>
      {hidden.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="label mr-1">Add</span>
          {hidden.map((w) => (
            <Button key={w.id} className={small} title={w.summary} onClick={() => save((l) => ({ ...l, widgets: [...l.widgets, w.id] }))}>
              <Icon name="plus" size={14} />
              {w.label}
            </Button>
          ))}
        </div>
      )}
      <Button className={`${small} mt-3`} onClick={reset}>
        Reset to default
      </Button>
    </Panel>
  );
}

/** The toggle that shows the controls: "Edit layout" / "Done". */
export function EditLayoutButton({ editing, disabled, onToggle }: { editing: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <Button className={small} disabled={disabled} aria-pressed={editing} onClick={onToggle}>
      {editing ? "Done" : "Edit layout"}
    </Button>
  );
}

/** Pointer drag for one widget: it follows the pointer, the widget under it is
 *  marked as the drop target, and releasing calls `drop` with that widget's id. */
function useDrag(drop: (target: string) => void) {
  const state = useRef<{ x: number; y: number; scroll: number; el: HTMLElement; main: HTMLElement | null; over?: HTMLElement }>(undefined);
  const end = (commit: boolean) => {
    const d = state.current;
    if (!d) return;
    state.current = undefined;
    d.el.style.transform = "";
    d.el.removeAttribute("data-dragging");
    d.over?.removeAttribute("data-drop");
    const target = d.over?.dataset.widget;
    if (commit && target) drop(target);
  };
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      const el = e.currentTarget.closest<HTMLElement>("[data-widget]");
      if (e.button !== 0 || !el) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const main = el.closest("main");
      state.current = { x: e.clientX, y: e.clientY, scroll: main?.scrollTop ?? 0, el, main };
      el.setAttribute("data-dragging", "");
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const d = state.current;
      if (!d) return;
      // Near the top or bottom edge, scroll the page so far widgets can be reached.
      if (d.main && e.clientY < 96) d.main.scrollTop -= 14;
      else if (d.main && e.clientY > window.innerHeight - 96) d.main.scrollTop += 14;
      const dy = e.clientY - d.y + (d.main?.scrollTop ?? 0) - d.scroll;
      d.el.style.transform = `translate(${e.clientX - d.x}px, ${dy}px)`;
      const over = document
        .elementsFromPoint(e.clientX, e.clientY)
        .map((n) => n.closest<HTMLElement>("[data-widget]"))
        .find((n): n is HTMLElement => !!n && n !== d.el);
      if (over !== d.over) {
        d.over?.removeAttribute("data-drop");
        over?.setAttribute("data-drop", "");
        d.over = over;
      }
    },
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false),
  };
}
