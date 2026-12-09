import { useRef, useState, type FormEvent } from "react";
import type { CategoriesState } from "../hooks/useCategories";
import { MAX_NAME, MAX_PER_ITEM, PALETTE, SUGGESTED_ICONS, categoryTree, nameProblem, type Category, type CategoryItem } from "../lib/categories";
import { Button, inputClass } from "./ui";

// Shared task and reminder categories (D-049), with one level of
// subcategories (D-061). Built from the existing chips, pills, and inputs.

const small = "min-h-7 px-2 text-[10px]";

function Dot({ color }: { color: string }) {
  return <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />;
}

/** Compact, read-only category labels for a row's meta line. */
export function CategoryChips({ categories }: { categories: Category[] }) {
  if (categories.length === 0) return null;
  return (
    <>
      {categories.map((c) => (
        <span key={c.id} className="inline-flex items-center gap-1">
          <Dot color={c.color} />
          {c.icon && <span aria-hidden>{c.icon}</span>}
          {c.name}
        </span>
      ))}
    </>
  );
}

/** `<option>`s for a category filter: subcategories indented under their parent. */
export function CategoryOptions({ categories }: { categories: Category[] | undefined }) {
  return (
    <>
      {categoryTree(categories).map(({ category: c, depth }) => (
        <option key={c.id} value={c.id}>
          {depth ? "   ↳ " : ""}
          {c.icon ? `${c.icon} ` : ""}
          {c.name}
        </option>
      ))}
    </>
  );
}

/** Toggle chips for an item's categories, grouped by parent, with inline create. */
export function CategoryPicker(props: {
  state: CategoriesState;
  selected: string[];
  disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  const { state, selected, disabled, onChange } = props;
  const [name, setName] = useState("");
  const problem = name.trim() ? nameProblem(state.categories, name) : undefined;
  const full = selected.length >= MAX_PER_ITEM;
  const tree = categoryTree(state.categories);

  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || problem || full) return;
    const created = await state.create({ name: name.trim(), color: PALETTE[(state.categories?.length ?? 0) % PALETTE.length].color });
    if (created) {
      setName("");
      onChange([...selected, created.id]);
    }
  };
  const chip = (c: Category) => {
    const on = selected.includes(c.id);
    return (
      <button
        key={c.id}
        type="button"
        aria-pressed={on}
        disabled={disabled || (!on && full)}
        onClick={() => toggle(c.id)}
        className={`inline-flex min-h-7 items-center gap-1.5 rounded-full border-2 px-2.5 font-display text-[12px] font-bold disabled:opacity-50 ${
          on ? "border-edge bg-accent text-accent-ink" : "border-line text-muted hover:border-edge hover:text-ink"
        }`}
      >
        <Dot color={c.color} />
        {c.icon && <span aria-hidden>{c.icon}</span>}
        {c.name}
      </button>
    );
  };

  return (
    <div>
      <p className="label mb-1">categories</p>
      {state.categories === undefined ? (
        <p className="text-sm text-muted">{state.loading ? "Loading categories…" : "Categories couldn't be loaded."}</p>
      ) : (
        <div role="group" aria-label="Categories" className="mb-2 flex flex-col gap-1.5">
          {tree.length === 0 && <span className="text-sm text-muted">No categories yet. Add one below.</span>}
          {tree
            .filter((n) => n.depth === 0)
            .map(({ category: top }) => {
              const children = tree.filter((n) => n.depth === 1 && n.category.parent_id === top.id).map((n) => n.category);
              return (
                <div key={top.id} className="flex flex-wrap items-center gap-1.5">
                  {chip(top)}
                  {children.length > 0 && (
                    <span className="flex flex-wrap items-center gap-1.5 border-l-2 border-line pl-1.5">{children.map(chip)}</span>
                  )}
                </div>
              );
            })}
        </div>
      )}
      <form onSubmit={(e) => void add(e)} className="flex gap-2">
        <input
          value={name}
          disabled={disabled || state.categories === undefined}
          maxLength={MAX_NAME}
          onChange={(e) => setName(e.target.value)}
          placeholder="New category…"
          aria-label="New category"
          className={`${inputClass} min-w-0 flex-1`}
        />
        <Button type="submit" className={small} disabled={disabled || !name.trim() || !!problem || full}>
          Add
        </Button>
      </form>
      {problem && <p className="mt-1 text-xs text-bad">{problem}</p>}
      {full && <p className="mt-1 text-xs text-muted">At most {MAX_PER_ITEM} categories per item.</p>}
      {state.error && (
        <p role="alert" className="mt-1 text-xs text-bad">
          {state.error}
        </p>
      )}
    </div>
  );
}

/**
 * The category list as a tree. Tap a row to edit it; "+ sub" adds a
 * subcategory under a top-level category.
 */
export function CategoryManager({ state, disabled }: { state: CategoriesState; disabled: boolean }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(PALETTE[0].color);
  const [icon, setIcon] = useState("");
  const [parent, setParent] = useState("");
  const [open, setOpen] = useState<string>();
  const nameInput = useRef<HTMLInputElement>(null);
  const problem = name.trim() ? nameProblem(state.categories, name) : undefined;
  const tree = categoryTree(state.categories);
  const tops = tree.filter((n) => n.depth === 0).map((n) => n.category);
  const parentName = tops.find((c) => c.id === parent)?.name;

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || problem) return;
    if (await state.create({ name: name.trim(), color, icon: icon || null, parent_id: parent || null })) {
      setName("");
      setIcon("");
    }
  };
  const addUnder = (c: Category) => {
    setParent(c.id);
    setColor(c.color);
    nameInput.current?.focus();
  };

  return (
    <div className="flex flex-col gap-3">
      {state.loading && !state.categories ? (
        <p className="text-sm text-muted">Loading categories…</p>
      ) : !state.categories ? (
        <div className="text-sm">
          <p className="text-muted">Categories couldn't be loaded.</p>
          <Button className={`${small} mt-2`} onClick={state.reload}>
            Try again
          </Button>
        </div>
      ) : tree.length === 0 ? (
        <p className="text-sm text-muted">No categories yet. Add one below; subcategories go under a category.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {tree.map(({ category: c, depth }) => (
            <CategoryRow
              key={`${c.id}:${c.updated_at}`}
              category={c}
              depth={depth}
              tops={tops}
              hasChildren={tree.some((n) => n.category.parent_id === c.id)}
              open={open === c.id}
              onToggle={() => setOpen(open === c.id ? undefined : c.id)}
              onAddSub={() => addUnder(c)}
              state={state}
              disabled={disabled}
            />
          ))}
        </ul>
      )}
      <form onSubmit={(e) => void add(e)} className="flex flex-col gap-2 border-t-2 border-edge pt-3">
        <p className="label">{parentName ? `new subcategory in ${parentName}` : "new category"}</p>
        <div className="flex gap-2">
          <input
            ref={nameInput}
            value={name}
            disabled={disabled}
            maxLength={MAX_NAME}
            onChange={(e) => setName(e.target.value)}
            placeholder={parentName ? "Subcategory name…" : "Category name…"}
            aria-label="New category name"
            className={`${inputClass} min-w-0 flex-1`}
          />
          <Button type="submit" variant="primary" className={small} disabled={disabled || !name.trim() || !!problem}>
            Add
          </Button>
        </div>
        <ParentSelect value={parent} tops={tops} disabled={disabled} onChange={setParent} label="New category goes in" />
        <IconPicker key={icon ? "set" : "empty"} value={icon} disabled={disabled} onChange={setIcon} label="New category icon" />
        <Swatches value={color} disabled={disabled} onChange={setColor} label="New category colour" />
      </form>
      {problem && <p className="text-xs text-bad">{problem}</p>}
      {state.error && (
        <p role="alert" className="text-sm text-bad">
          {state.error}
        </p>
      )}
    </div>
  );
}

/** Suggested icons as a radio group, plus "none" and a custom glyph. */
function IconPicker({ value, disabled, onChange, label }: { value: string; disabled: boolean; onChange: (icon: string) => void; label: string }) {
  const [custom, setCustom] = useState(SUGGESTED_ICONS.includes(value) ? "" : value);
  const cell = (on: boolean) =>
    `grid size-8 place-items-center rounded-md border-2 text-base leading-none disabled:opacity-50 ${
      on ? "border-edge bg-accent shadow-[2px_2px_0_0_var(--edge)]" : "border-transparent hover:border-edge"
    }`;
  return (
    <div className="flex flex-col gap-1.5">
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1">
        <button type="button" role="radio" aria-checked={!value} aria-label="No icon" title="No icon" disabled={disabled} onClick={() => onChange("")} className={`${cell(!value)} font-display text-[10px] font-extrabold text-muted uppercase`}>
          —
        </button>
        {SUGGESTED_ICONS.map((i) => (
          <button key={i} type="button" role="radio" aria-checked={value === i} aria-label={i} disabled={disabled} onClick={() => onChange(i)} className={cell(value === i)}>
            {i}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2">
        <span className="label shrink-0">or type one</span>
        <input
          value={custom}
          disabled={disabled}
          maxLength={8}
          onChange={(e) => setCustom(e.target.value)}
          onBlur={() => custom.trim() && custom.trim() !== value && onChange(custom.trim())}
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), (e.target as HTMLInputElement).blur())}
          placeholder="🙂"
          aria-label={`Custom ${label.toLowerCase()}`}
          className={`${inputClass} min-h-8 w-20 text-center`}
        />
      </label>
    </div>
  );
}

/** Colour as a row of swatches (a radio group). */
function Swatches({ value, disabled, onChange, label }: { value: string; disabled: boolean; onChange: (c: string) => void; label: string }) {
  const options = PALETTE.some((p) => p.color === value) ? PALETTE : [{ color: value, label: "Current" }, ...PALETTE];
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((p) => (
        <button
          key={p.color}
          type="button"
          role="radio"
          aria-checked={p.color === value}
          aria-label={p.label}
          title={p.label}
          disabled={disabled}
          onClick={() => onChange(p.color)}
          className={`size-7 rounded-full border-2 border-edge disabled:opacity-50 ${p.color === value ? "shadow-[2px_2px_0_0_var(--edge)] ring-2 ring-canvas ring-inset" : "hover:-translate-y-px"}`}
          style={{ backgroundColor: p.color }}
        />
      ))}
    </div>
  );
}

function ParentSelect(props: { value: string; tops: Category[]; disabled: boolean; onChange: (id: string) => void; label: string }) {
  return (
    <label className="flex items-center gap-2">
      <span className="label shrink-0">in</span>
      <select value={props.value} disabled={props.disabled} aria-label={props.label} onChange={(e) => props.onChange(e.target.value)} className={`${inputClass} min-w-0 flex-1`}>
        <option value="">Top level</option>
        {props.tops.map((c) => (
          <option key={c.id} value={c.id}>
            {c.icon ? `${c.icon} ` : ""}
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function CategoryRow(props: {
  category: CategoryItem;
  depth: 0 | 1;
  tops: Category[];
  hasChildren: boolean;
  open: boolean;
  onToggle: () => void;
  onAddSub: () => void;
  state: CategoriesState;
  disabled: boolean;
}) {
  const { category, state, disabled } = props;
  const [name, setName] = useState(category.name);
  const [confirm, setConfirm] = useState(false);
  const problem = nameProblem(state.categories, name, category.id);
  const count = category.task_ids.length;

  const saveName = () => {
    if (problem || name.trim() === category.name) return setName(category.name);
    void state.update(category.id, { name: name.trim() });
  };

  return (
    <li className={props.depth ? "ml-5 border-l-2 border-line pl-2" : ""}>
      <div className={`flex items-center gap-2 rounded-md px-1.5 py-1 ${props.open ? "bg-sunken" : "hover:bg-sunken/50"}`}>
        <button
          type="button"
          onClick={props.onToggle}
          aria-expanded={props.open}
          aria-label={`Edit ${category.name}, ${count} ${count === 1 ? "task" : "tasks"}`}
          className="flex min-h-8 min-w-0 flex-1 items-center gap-2 text-left"
        >
          <Dot color={category.color} />
          {category.icon && <span aria-hidden>{category.icon}</span>}
          <span className="truncate text-sm font-semibold">{category.name}</span>
          <span className="font-mono text-[11px] text-muted">
            {count} {count === 1 ? "task" : "tasks"}
          </span>
        </button>
        {props.depth === 0 && (
          <Button className={small} disabled={disabled} onClick={props.onAddSub} aria-label={`Add a subcategory to ${category.name}`}>
            + Sub
          </Button>
        )}
      </div>
      {props.open && (
        <div className="mt-1 mb-2 flex flex-col gap-2 rounded-lg border-2 border-edge bg-panel p-3">
          <input
            value={name}
            disabled={disabled}
            maxLength={MAX_NAME}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            aria-label={`Name of ${category.name}`}
            className={inputClass}
          />
          {problem && <p className="text-xs text-bad">{problem}</p>}
          <IconPicker
            value={category.icon ?? ""}
            disabled={disabled}
            onChange={(icon) => icon !== (category.icon ?? "") && void state.update(category.id, { icon: icon || null })}
            label={`Icon of ${category.name}`}
          />
          <Swatches value={category.color} disabled={disabled} onChange={(color) => void state.update(category.id, { color })} label={`Colour of ${category.name}`} />
          {props.hasChildren ? (
            <p className="text-xs text-muted">Has subcategories, so it stays at the top level.</p>
          ) : (
            <ParentSelect
              value={category.parent_id ?? ""}
              tops={props.tops.filter((t) => t.id !== category.id)}
              disabled={disabled}
              onChange={(id) => void state.update(category.id, { parent_id: id || null })}
              label={`Where ${category.name} goes`}
            />
          )}
          <div className="flex justify-end">
            {confirm ? (
              <span className="flex gap-1.5">
                <Button className={small} onClick={() => setConfirm(false)}>
                  Keep
                </Button>
                <Button variant="danger" className={small} onClick={() => void state.remove(category.id)} aria-label={`Confirm delete ${category.name}`}>
                  Confirm delete
                </Button>
              </span>
            ) : (
              <Button variant="danger" className={small} disabled={disabled} onClick={() => setConfirm(true)} aria-label={`Delete ${category.name}`}>
                Delete
              </Button>
            )}
          </div>
          {confirm && props.hasChildren && <p className="text-xs text-muted">Its subcategories move to the top level.</p>}
        </div>
      )}
    </li>
  );
}
