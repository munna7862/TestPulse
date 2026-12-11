import {
  type CreateQuarantineBody,
  OpenQuarantineResponseSchema,
  ProjectTestCaseParamsSchema,
  QuarantineDetailResponseSchema,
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

export async function getCaseQuarantine(
  projectId: string,
  testCaseId: string,
  quarantineId: string,
  signal: AbortSignal,
) {
  const detail = await request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/quarantines/${encodeURIComponent(quarantineId)}`,
    schema: QuarantineDetailResponseSchema,
    parseEnvelope: true,
    signal,
  });
  if (detail.data.id !== quarantineId || detail.data.projectId !== projectId || detail.data.testCaseId !== testCaseId) {
    throw new Error("Mismatched quarantine record");
  }
  return detail;
}

export async function openCaseQuarantine(
  projectId: string,
  testCaseId: string,
  body: CreateQuarantineBody,
  signal: AbortSignal,
) {
  const record = await request({
    path: `${testCaseApiPath(projectId, testCaseId)}/quarantine`,
    method: "POST",
    schema: OpenQuarantineResponseSchema.shape.data,
    body,
    signal,
  });
  if (record.projectId !== projectId || record.testCaseId !== testCaseId) {
    throw new Error("Mismatched quarantine record");
  }
  return record;
}
