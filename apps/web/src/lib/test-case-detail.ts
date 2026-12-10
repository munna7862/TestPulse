import {
  ProjectTestCaseParamsSchema,
  TestCaseDetailResponseSchema,
  TestCaseHistoryResponseSchema,
} from "@testpulse/shared";
import { createApiClient } from "./api-client";

const request = createApiClient();

export function testCaseDashboardPath(orgSlug: string, projectSlug: string, testCaseId: string): string | null {
  if (!ProjectTestCaseParamsSchema.shape.testCaseId.safeParse(testCaseId).success) return null;
  return `/o/${encodeURIComponent(orgSlug)}/p/${encodeURIComponent(projectSlug)}/tests/${testCaseId}`;
}

function testCaseApiPath(projectId: string, testCaseId: string) {
  return `/api/v1/projects/${encodeURIComponent(projectId)}/test-cases/${encodeURIComponent(testCaseId)}`;
}

export async function getTestCase(projectId: string, testCaseId: string, signal: AbortSignal) {
  const data = await request({
    path: testCaseApiPath(projectId, testCaseId),
    schema: TestCaseDetailResponseSchema.shape.data,
    signal,
  });
  if (data.id !== testCaseId || data.projectId !== projectId) throw new Error("Mismatched test case");
  return data;
}

export function getTestCaseHistory(projectId: string, testCaseId: string, branch: string, signal: AbortSignal) {
  const query = branch ? `?${new URLSearchParams({ branch })}` : "";
  return request({
    path: `${testCaseApiPath(projectId, testCaseId)}/history${query}`,
    schema: TestCaseHistoryResponseSchema.shape.data,
    signal,
  });
}
