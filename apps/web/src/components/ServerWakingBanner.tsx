"use client";

import { useSyncExternalStore } from "react";
import { isServerWaking, subscribeServerWaking } from "../lib/server-waking";

/**
 * Shown while a request waits for the API to start (FR-DASH-04). The free-tier API sleeps when idle and takes about a
 * minute to wake, so this replaces what would otherwise be an error. It disappears as soon as the API answers.
 */
export function ServerWakingBanner({ className = "" }: { className?: string }) {
  const waking = useSyncExternalStore(subscribeServerWaking, isServerWaking, () => false);
  if (!waking) return null;
  return (
    <div
      role="status"
      className={`flex items-center gap-2 rounded-md border border-border bg-muted p-3 text-sm text-foreground ${className}`}
    >
      <span
        aria-hidden="true"
        className="size-2 shrink-0 animate-pulse rounded-full bg-primary motion-reduce:animate-none"
      />
      <span>Waking up the server… This can take up to a minute after a quiet spell.</span>
    </div>
  );
}
