"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { watchProjectRuns } from "./project-realtime";

export function useProjectRunRealtime(projectId?: string, detailScope?: string, runId?: string) {
  const queryClient = useQueryClient();
  const [pollingKey, setPollingKey] = useState<string>();
  const viewKey = JSON.stringify([projectId, detailScope, runId]);
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    let refreshing = false;
    let dirty = false;
    const accessKey = detailScope ? ["run-detail", detailScope] : ["projects", projectId, "runs"];
    // Only the live snapshot changes with progress; failure text remains on-demand.
    const queryKey = detailScope ? [...accessKey, "snapshot"] : accessKey;
    const refresh = async () => {
      if (refreshing) {
        dirty = true;
        return;
      }
      refreshing = true;
      try {
        do {
          // Don't cancel an in-flight pagination read. Fetch once more if the hint arrived during it.
          dirty = queryClient.isFetching({ queryKey, type: "active" }) > 0;
          await queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false });
        } while (active && dirty);
      } finally {
        refreshing = false;
      }
    };
    const stop = watchProjectRuns({
      endpoint: process.env.NEXT_PUBLIC_SOCKET_URL ?? "",
      projectId,
      ...(runId !== undefined ? { runId } : {}),
      catchUp: () => void refresh(),
      degradedChanged: (enabled) =>
        setPollingKey((current) => (enabled ? viewKey : current === viewKey ? undefined : current)),
      accessChanged: () => {
        // Discard the whole scope, including cached failure text, before REST reauthorizes.
        dirty = false;
        void queryClient.resetQueries({ queryKey: accessKey });
      },
    });
    return () => {
      active = false;
      stop();
    };
  }, [detailScope, projectId, queryClient, runId, viewKey]);
  return projectId !== undefined && pollingKey === viewKey;
}
