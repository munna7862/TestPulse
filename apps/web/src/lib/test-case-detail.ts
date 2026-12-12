import {
  type ChangeQuarantineBodySchema,
  ChangeQuarantineResponseSchema,
  type CreateQuarantineBody,
  LabelSchema,
  MAX_LABELS_PER_TEST_CASE,
  OpenQuarantineResponseSchema,
  ProjectLabelsResponseSchema,
  ProjectTestCaseParamsSchema,
  QuarantineDetailResponseSchema,
  TestCaseDetailResponseSchema,
  TestCaseHistoryResponseSchema,
  TestCaseLabelsResponseSchema,
} from "@testpulse/shared";
import type { z } from "zod";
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

function quarantineApiPath(projectId: string, quarantineId: string): string {
  return `/api/v1/projects/${encodeURIComponent(projectId)}/quarantines/${encodeURIComponent(quarantineId)}`;
}

export async function getCaseQuarantine(
  projectId: string,
  testCaseId: string,
  quarantineId: string,
  signal: AbortSignal,
) {
  const detail = await request({
    path: quarantineApiPath(projectId, quarantineId),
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

export async function changeCaseQuarantine(
  projectId: string,
  testCaseId: string,
  quarantineId: string,
  body: z.infer<typeof ChangeQuarantineBodySchema>,
  signal: AbortSignal,
) {
  const record = await request({
    path: quarantineApiPath(projectId, quarantineId),
    method: "PATCH",
    schema: ChangeQuarantineResponseSchema.shape.data,
    body,
    signal,
  });
  if (record.id !== quarantineId || record.projectId !== projectId || record.testCaseId !== testCaseId) {
    throw new Error("Mismatched quarantine record");
  }
  return record;
}

/** Adds a typed label to the list, or explains why it can't be added. */
export function addLabel(current: readonly string[], raw: string): { labels: string[] } | { error: string } {
  const parsed = LabelSchema.safeParse(raw);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Enter a valid label";
    return { error: `${message}.` };
  }
  if (current.includes(parsed.data)) return { error: `“${parsed.data}” is already applied.` };
  if (current.length >= MAX_LABELS_PER_TEST_CASE) {
    return { error: `A test case can have at most ${MAX_LABELS_PER_TEST_CASE} labels.` };
  }
  return { labels: [...current, parsed.data] };
}

export async function saveTestCaseLabels(projectId: string, testCaseId: string, labels: string[]) {
  const saved = await request({
    path: `${testCaseApiPath(projectId, testCaseId)}/labels`,
    method: "PUT",
    schema: TestCaseLabelsResponseSchema.shape.data,
    body: { labels },
  });
  return saved.labels;
}

export function getProjectLabels(projectId: string, signal: AbortSignal) {
  return request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/labels`,
    schema: ProjectLabelsResponseSchema.shape.data,
    signal,
  });
}
