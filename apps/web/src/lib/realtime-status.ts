/** What the header shows about live updates: nothing on pages without a live view. */
export type RealtimeStatus = "live" | "reconnecting" | "offline";
type WatcherState = "connecting" | "live" | "polling";

const watchers = new Map<symbol, WatcherState>();
const listeners = new Set<() => void>();
let status: RealtimeStatus | null = null;

function recompute() {
  const states = [...watchers.values()];
  const next: RealtimeStatus | null =
    states.length === 0
      ? null
      : states.includes("live")
        ? "live"
        : states.includes("polling")
          ? "offline"
          : "reconnecting";
  if (next === status) return;
  status = next;
  for (const listener of listeners) listener();
}

/** Registers one live connection; the header combines every open one. */
export function trackRealtimeConnection(): { set: (state: WatcherState) => void; release: () => void } {
  const id = Symbol("realtime-watcher");
  watchers.set(id, "connecting");
  recompute();
  return {
    set(state) {
      if (!watchers.has(id)) return;
      watchers.set(id, state);
      recompute();
    },
    release() {
      if (watchers.delete(id)) recompute();
    },
  };
}

export function realtimeStatus(): RealtimeStatus | null {
  return status;
}

export function subscribeRealtimeStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
