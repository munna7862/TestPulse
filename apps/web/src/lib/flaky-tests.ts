import { FlakyTestListResponseSchema } from "@testpulse/shared";
import { createApiClient } from "./api-client";

const request = createApiClient();

export function flakyTestsDashboardPath(orgSlug: string, projectSlug: string) {
  return `/o/${encodeURIComponent(orgSlug)}/p/${encodeURIComponent(projectSlug)}/flaky`;
}

export async function listFlakyTests(projectId: string, cursor: string | null, signal: AbortSignal) {
  const query = cursor ? `?${new URLSearchParams({ cursor })}` : "";
  const snapshot = await request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/flaky-tests${query}`,
    schema: FlakyTestListResponseSchema,
    parseEnvelope: true,
    signal,
  });
  if (snapshot.data.some((row) => row.projectId !== projectId)) throw new Error("Mismatched flaky-test project");
  return snapshot;
}
