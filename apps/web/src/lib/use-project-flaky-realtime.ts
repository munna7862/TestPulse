"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent } from "react";
import { watchProject } from "./project-realtime";

export function useProjectFlakyRealtime({
  projectId,
  orgId,
  scope,
  testCaseId,
  onAccessLost,
}: {
  projectId?: string | undefined;
  orgId?: string | undefined;
  scope: string;
  testCaseId?: string;
  onAccessLost: () => void;
}) {
  const queryClient = useQueryClient();
  const deny = useEffectEvent(onAccessLost);
  useEffect(() => {
    if (!projectId || !orgId) return;
    const accessKey = testCaseId ? ["test-case", scope] : ["ranked-flaky-tests", scope, projectId];
    const liveReads = testCaseId
      ? {
          queryKey: accessKey,
          predicate: ({ queryKey }: { queryKey: readonly unknown[] }) =>
            queryKey[2] === "summary" ||
            (queryKey[2] === projectId && queryKey[3] === testCaseId && queryKey[4] === "quarantine") ||
            (queryKey[2] === orgId &&
              queryKey[3] === projectId &&
              queryKey[4] === testCaseId &&
              queryKey[5] === "annotations"),
        }
      : { queryKey: accessKey };
    let active = true;
    let refreshing = false;
    let dirty = false;
    const refresh = async () => {
      if (!active) return;
      if (refreshing) {
        dirty = true;
        return;
      }
      refreshing = true;
      try {
        do {
          // A hint during an existing fetch needs a read after that fetch; don't cancel pagination.
          dirty = queryClient.isFetching({ ...liveReads, type: "active" }) > 0;
          await queryClient.invalidateQueries(liveReads, { cancelRefetch: false });
        } while (active && dirty);
      } finally {
        refreshing = false;
      }
    };
    const stop = watchProject({
      endpoint: process.env.NEXT_PUBLIC_SOCKET_URL ?? "",
      projectId,
      flaky: { orgId, ...(testCaseId ? { testCaseId } : {}) },
      catchUp: () => void refresh(),
      accessChanged: () => {
        active = false;
        deny();
        void queryClient.cancelQueries({ queryKey: accessKey });
      },
    });
    return () => {
      active = false;
      stop();
    };
  }, [orgId, projectId, queryClient, scope, testCaseId]);
}
