import { QuarantineListResponseSchema } from "@testpulse/shared";
import { createApiClient } from "./api-client";

const request = createApiClient();

export type OpenQuarantineStatus = "ACTIVE" | "INVESTIGATING";

export function quarantineDashboardPath(orgSlug: string, projectSlug: string) {
  return `/o/${encodeURIComponent(orgSlug)}/p/${encodeURIComponent(projectSlug)}/quarantines`;
}

export async function listProjectQuarantines(
  projectId: string,
  status: OpenQuarantineStatus,
  cursor: string | null,
  signal: AbortSignal,
) {
  const filters = new URLSearchParams({ status, ...(cursor ? { cursor } : {}) });
  const page = await request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/quarantines?${filters}`,
    schema: QuarantineListResponseSchema,
    parseEnvelope: true,
    signal,
  });
  if (page.data.some((row) => row.projectId !== projectId || row.status !== status)) {
    throw new Error("Mismatched quarantine page");
  }
  return page;
}
