import { useEffect, useState } from "react";
import { PROPOSED_EVENT } from "../lib/api";

// A change to a shared item waits for the partner (D-052). The screen that
// made it shows the confirmed item; this says why it didn't change yet.
export function ProposedToast() {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const on = () => setShown(Date.now());
    window.addEventListener(PROPOSED_EVENT, on);
    return () => window.removeEventListener(PROPOSED_EVENT, on);
  }, []);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(0), 8000);
    return () => clearTimeout(t);
  }, [shown]);
  if (!shown) return null;
  return (
    <div role="status" className="fixed inset-x-3 bottom-24 z-50 mx-auto flex max-w-md items-center gap-3 rounded-lg border-[2.5px] border-edge bg-panel px-4 py-3 text-sm shadow-[var(--hard)] lg:bottom-6">
      <span className="flex-1">Shared item: your change was sent to your partner to approve.</span>
      <a href="#/together" className="text-link underline" onClick={() => setShown(0)}>
        View
      </a>
    </div>
  );
}
