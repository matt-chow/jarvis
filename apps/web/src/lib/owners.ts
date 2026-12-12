import { useState } from "react";

/** Whose time it is (D-064). Colours and labels are a per-device choice. */
export type Owner = "me" | "partner" | "together";
export type Swatch = "accent" | "pink" | "mint" | "plain";

/** Fill classes per swatch. Literal strings so Tailwind keeps them. */
export const SWATCH_FILL: Record<Swatch, string> = {
  accent: "bg-accent text-accent-ink",
  pink: "bg-pink text-[#111111]",
  mint: "bg-mint text-[#111111]",
  plain: "bg-panel text-ink",
};
export const SWATCH_NAMES: Record<Swatch, string> = { accent: "Yellow", pink: "Pink", mint: "Mint", plain: "Outline" };

export interface OwnerStyle {
  colour: Record<Owner, Swatch>;
  /** Blank means the default: "You", the partner's name, "Together". */
  label: Record<Owner, string>;
}
export const DEFAULT_OWNERS: OwnerStyle = { colour: { me: "accent", partner: "pink", together: "mint" }, label: { me: "", partner: "", together: "" } };

const KEY = "together:owners";

export function readOwners(): OwnerStyle {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<OwnerStyle> | null;
    const colour = { ...DEFAULT_OWNERS.colour, ...s?.colour };
    for (const o of Object.keys(colour) as Owner[]) if (!(colour[o] in SWATCH_FILL)) colour[o] = DEFAULT_OWNERS.colour[o];
    return { colour, label: { ...DEFAULT_OWNERS.label, ...s?.label } };
  } catch {
    return DEFAULT_OWNERS;
  }
}

export function useOwners(): [OwnerStyle, (s: OwnerStyle) => void] {
  const [s, set] = useState(readOwners);
  return [
    s,
    (next) => {
      localStorage.setItem(KEY, JSON.stringify(next));
      set(next);
    },
  ];
}

/** "You" / "Alex" / "Together", or the label chosen on this device. */
export const ownerName = (style: OwnerStyle, o: Owner, partnerName: string) => style.label[o].trim() || (o === "me" ? "You" : o === "partner" ? partnerName : "Together");
