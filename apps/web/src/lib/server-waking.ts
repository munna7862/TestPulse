/**
 * Whether any request is waiting for a sleeping API to wake up (FR-DASH-04). The free-tier API sleeps when idle and
 * takes about a minute to start, so the app shows "Waking up the server…" instead of an error while it waits.
 */
let waiting = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function subscribeServerWaking(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isServerWaking(): boolean {
  return waiting > 0;
}

/** Marks one request as waiting; call the returned function once when it stops waiting, whatever the outcome. */
export function startServerWaking(): () => void {
  waiting++;
  if (waiting === 1) notify();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    waiting--;
    if (waiting === 0) notify();
  };
}
