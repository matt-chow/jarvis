import { Button, Panel } from "../../components/ui";
import { DEFAULT_OWNERS, ownerName, SWATCH_FILL, SWATCH_NAMES, useOwners, type Owner, type Swatch } from "../../lib/owners";

/** Colours and names for you, your partner and together, on this device (D-064). */
export function OwnerColours({ partnerName }: { partnerName: string }) {
  const [style, setStyle] = useOwners();
  const rows: Owner[] = ["me", "partner", "together"];
  return (
    <Panel title="Calendar colours">
      <p className="mb-3 text-sm text-muted">Who's who on the Overview and both calendars. Saved on this device; labels are always shown next to colours.</p>
      <ul className="flex flex-col gap-3">
        {rows.map((o) => {
          const name = ownerName(style, o, partnerName);
          return (
            <li key={o} className="flex flex-wrap items-center gap-2 text-sm">
              <input
                aria-label={`Label for ${name}`}
                className="min-h-9 w-32 rounded-sm border-2 border-edge bg-panel px-2"
                maxLength={24}
                placeholder={ownerName(DEFAULT_OWNERS, o, partnerName)}
                value={style.label[o]}
                onChange={(e) => setStyle({ ...style, label: { ...style.label, [o]: e.target.value } })}
              />
              <div role="radiogroup" aria-label={`Colour for ${name}`} className="flex gap-1">
                {(Object.keys(SWATCH_FILL) as Swatch[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="radio"
                    aria-checked={style.colour[o] === s}
                    aria-label={SWATCH_NAMES[s]}
                    title={SWATCH_NAMES[s]}
                    onClick={() => setStyle({ ...style, colour: { ...style.colour, [o]: s } })}
                    className={`size-9 rounded-sm border-2 border-edge ${SWATCH_FILL[s]} ${style.colour[o] === s ? "outline-2 outline-offset-2 outline-ink" : ""}`}
                  />
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      <Button variant="ghost" className="mt-3 min-h-8 px-2.5 text-xs" onClick={() => setStyle(DEFAULT_OWNERS)}>
        Reset colours
      </Button>
    </Panel>
  );
}
