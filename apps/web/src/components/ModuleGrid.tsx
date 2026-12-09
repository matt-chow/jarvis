import type { ModuleProps } from "../App";
import { MODULES, type ModuleId } from "../lib/modules";
import { TileFace } from "./shell/NavTiles";
import { StageTag } from "./ui";

/** Every module as a card: the Home "modules" widget and the phone's Modules screen. */
export function ModuleGrid({ navigate, exclude = [] }: { navigate: ModuleProps["navigate"]; exclude?: readonly ModuleId[] }) {
  return (
    // Two compact columns on a phone; the summary appears from `sm` up.
    <ul className="grid grid-cols-2 gap-3 lg:grid-cols-3">
      {MODULES.filter((m) => !exclude.includes(m.id)).map((m) => (
        <li key={m.id}>
          <button
            type="button"
            onClick={() => navigate(m.id)}
            className="press group flex h-full w-full flex-col card p-4 text-left transition-colors hover:-translate-y-0.5 focus-visible:-translate-y-0.5 sm:p-5"
          >
            <span className="flex items-start justify-between">
              <span aria-hidden>
                <TileFace icon={m.icon} on={false} />
              </span>
              {m.stage !== "ready" && <StageTag stage={m.stage} />}
            </span>
            <span className="mt-4 font-display text-[19px] leading-tight font-extrabold tracking-[-0.02em]">{m.label}</span>
            <span className="mt-1 hidden text-sm text-muted sm:block">{m.summary}</span>
            <span className="label mt-auto pt-3 text-muted">{m.offline ? "works offline" : "needs connection"}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
