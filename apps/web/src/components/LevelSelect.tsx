import type { Level } from "../lib/api";

/** Who sees a new item (D-063). Empty = the default (category, then module). */
export function LevelSelect({ value, onChange, label, className = "", defaultLabel = "Default" }: { value: Level | ""; onChange: (l: Level | "") => void; label: string; className?: string; defaultLabel?: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as Level | "")} aria-label={label} className={className}>
      <option value="">{defaultLabel}</option>
      <option value="private">Private</option>
      <option value="visible">Visible</option>
      <option value="together">Together</option>
    </select>
  );
}
