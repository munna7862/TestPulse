import { AnnotationListResponseSchema, AnnotationWriteResponseSchema, type AnnotationBody } from "@testpulse/shared";
import { z } from "zod";
import { createApiClient } from "./api-client";

const request = createApiClient();
export type AnnotationPage = z.infer<typeof AnnotationListResponseSchema>;
export type AnnotationItem = z.infer<typeof AnnotationWriteResponseSchema>["data"];

function annotationPath(projectId: string, testCaseId: string, annotationId?: string) {
  const path = `/api/v1/projects/${encodeURIComponent(projectId)}/test-cases/${encodeURIComponent(testCaseId)}/annotations`;
  return annotationId === undefined ? path : `${path}/${encodeURIComponent(annotationId)}`;
}

function assertScope(row: AnnotationItem, projectId: string, testCaseId: string, annotationId?: string) {
  if (
    row.projectId !== projectId ||
    row.testCaseId !== testCaseId ||
    (annotationId !== undefined && row.id !== annotationId)
  ) {
    throw new Error("Mismatched annotation");
  }
}

export async function listCaseAnnotations(
  projectId: string,
  testCaseId: string,
  cursor: string | null,
  signal: AbortSignal,
) {
  const search = cursor === null ? "" : `?${new URLSearchParams({ cursor })}`;
  const page = await request({
    path: annotationPath(projectId, testCaseId) + search,
    schema: AnnotationListResponseSchema,
    parseEnvelope: true,
    signal,
  });
  for (const row of page.data) assertScope(row, projectId, testCaseId);
  return page;
}

export async function createCaseAnnotation(
  projectId: string,
  testCaseId: string,
  body: AnnotationBody,
  signal: AbortSignal,
) {
  const row = await request({
    path: annotationPath(projectId, testCaseId),
    method: "POST",
    schema: AnnotationWriteResponseSchema.shape.data,
    body,
    signal,
  });
  assertScope(row, projectId, testCaseId);
  return row;
}

export async function editCaseAnnotation(
  projectId: string,
  testCaseId: string,
  annotationId: string,
  body: AnnotationBody,
  signal: AbortSignal,
) {
  const row = await request({
    path: annotationPath(projectId, testCaseId, annotationId),
    method: "PATCH",
    schema: AnnotationWriteResponseSchema.shape.data,
    body,
    signal,
  });
  assertScope(row, projectId, testCaseId, annotationId);
  return row;
}

export async function deleteCaseAnnotation(
  projectId: string,
  testCaseId: string,
  annotationId: string,
  signal: AbortSignal,
) {
  return request({
    path: annotationPath(projectId, testCaseId, annotationId),
    method: "DELETE",
    schema: z.undefined(),
    signal,
  });
}
