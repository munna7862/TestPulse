"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { watchProjectRuns } from "./project-realtime";

export function useProjectRunRealtime(projectId: string) {
  const queryClient = useQueryClient();
  useEffect(() => {
    let active = true;
    let refreshing = false;
    let dirty = false;
    const queryKey = ["projects", projectId, "runs"];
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
      catchUp: () => void refresh(),
      accessChanged: () => {
        // Reset both active and inactive filters before asking REST to reauthorize.
        void queryClient.resetQueries({ queryKey });
      },
    });
    return () => {
      active = false;
      stop();
    };
  }, [projectId, queryClient]);
}
