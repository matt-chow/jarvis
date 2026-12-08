import { useSyncExternalStore } from "react";
import { api } from "../lib/api";
import { UNREAD_EVENT, type Unread } from "../lib/messages";

// Unread partner messages (D-057). One poller for the whole app, running
// while something shows a badge: every 30 s when the page is visible, and at
// once on navigation, when this device reads a thread, or when the page
// comes back into view.

let current: Unread | undefined;
const listeners = new Set<() => void>();

async function refresh() {
  if (!navigator.onLine || document.visibilityState === "hidden") return;
  try {
    const next = await api.unread();
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    current = next;
  } catch {
    return; // Signed out, offline, or no partner yet: keep the last count.
  }
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  if (listeners.size === 1) {
    timer = window.setInterval(() => void refresh(), 30_000);
    window.addEventListener(UNREAD_EVENT, onEvent);
    window.addEventListener("hashchange", onEvent);
    document.addEventListener("visibilitychange", onEvent);
    void refresh();
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0) {
      window.clearInterval(timer);
      window.removeEventListener(UNREAD_EVENT, onEvent);
      window.removeEventListener("hashchange", onEvent);
      document.removeEventListener("visibilitychange", onEvent);
    }
  };
}

let timer: number | undefined;
const onEvent = () => void refresh();

export function useUnread(): Unread | undefined {
  return useSyncExternalStore(subscribe, () => current, () => undefined);
}
