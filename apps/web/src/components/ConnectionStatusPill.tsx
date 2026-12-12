"use client";

import * as React from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@testpulse/ui";
import { realtimeStatus, subscribeRealtimeStatus, type RealtimeStatus } from "../lib/realtime-status";

export type ConnectionStatus = RealtimeStatus;

interface ConnectionStatusPillProps {
  status: ConnectionStatus;
}

const statusConfig: Record<ConnectionStatus, { dot: string; label: string; tooltip: string }> = {
  live: {
    dot: "bg-status-passed",
    label: "Live",
    tooltip: "Connected to live test updates",
  },
  reconnecting: {
    dot: "bg-status-flaky animate-pulse",
    label: "Reconnecting",
    tooltip: "Reconnecting to live test updates…",
  },
  offline: {
    dot: "bg-status-failed",
    label: "Offline",
    tooltip: "Live updates are unavailable, so this page refreshes every 5 seconds while it retries.",
  },
};

export function ConnectionStatusPill({ status }: ConnectionStatusPillProps) {
  const config = statusConfig[status];

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <div
            tabIndex={0}
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-2.5 py-1 text-xs font-medium text-foreground select-none cursor-help"
          >
            <span className={`h-2 w-2 rounded-full ${config.dot}`} aria-hidden="true" />
            <span>{config.label}</span>
          </div>
        </TooltipTrigger>
        <TooltipContent>{config.tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** The header pill, driven by the page's live connections; hidden on pages without a live view. */
export function LiveConnectionStatus() {
  const status = React.useSyncExternalStore(subscribeRealtimeStatus, realtimeStatus, () => null);
  return status ? <ConnectionStatusPill status={status} /> : null;
}
