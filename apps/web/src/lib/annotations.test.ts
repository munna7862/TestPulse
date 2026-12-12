import { afterEach, expect, it, vi } from "vitest";
import { createCaseAnnotation, deleteCaseAnnotation, editCaseAnnotation, listCaseAnnotations } from "./annotations";

const request = vi.hoisted(() => vi.fn());
vi.mock("./api-client", () => ({ createApiClient: () => request }));
afterEach(() => request.mockReset());

const projectId = "01950000-0000-7000-8000-000000000301";
const testCaseId = "01950000-0000-7000-8000-000000000302";
const id = "01950000-0000-7000-8000-000000000303";
const other = "01950000-0000-7000-8000-000000000304";
const path = `/api/v1/projects/${projectId}/test-cases/${testCaseId}/annotations`;
const entry = {
  id,
  projectId,
  testCaseId,
  body: "literal **note**",
  authorName: "Member",
  authoredByRequester: true,
  createdAt: "2026-12-12T00:00:00.000Z",
  editedAt: null,
};
const page = { success: true, data: [entry], meta: { cursor: id, limit: 20 } };
const signal = new AbortController().signal;

it("lists the selected case and only returns rows that belong to that case", async () => {
  request.mockResolvedValueOnce(page);
  await expect(listCaseAnnotations(projectId, testCaseId, null, signal)).resolves.toEqual(page);
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ path, signal, parseEnvelope: true }));
  request.mockResolvedValueOnce(page);
  await listCaseAnnotations(projectId, testCaseId, id, signal);
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ path: path + "?cursor=" + id }));
  request.mockResolvedValueOnce({ ...page, data: [{ ...entry, projectId: other }] });
  await expect(listCaseAnnotations(projectId, testCaseId, null, signal)).rejects.toThrow("Mismatched annotation");
  request.mockResolvedValueOnce({ ...page, data: [{ ...entry, testCaseId: other }] });
  await expect(listCaseAnnotations(projectId, testCaseId, null, signal)).rejects.toThrow("Mismatched annotation");
});

it("uses the correct write paths, preserves explicit mention selection and validates returned identity", async () => {
  const body = { body: "note", mentionUserIds: [] };
  request.mockResolvedValueOnce(entry);
  await expect(createCaseAnnotation(projectId, testCaseId, body, signal)).resolves.toEqual(entry);
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ path, method: "POST", body, signal }));
  request.mockResolvedValueOnce(entry);
  await expect(editCaseAnnotation(projectId, testCaseId, id, body, signal)).resolves.toEqual(entry);
  expect(request).toHaveBeenLastCalledWith(
    expect.objectContaining({ path: path + "/" + id, method: "PATCH", body, signal }),
  );
  request.mockResolvedValueOnce({ ...entry, id: other });
  await expect(editCaseAnnotation(projectId, testCaseId, id, body, signal)).rejects.toThrow("Mismatched annotation");
  request.mockResolvedValueOnce({ ...entry, testCaseId: other });
  await expect(createCaseAnnotation(projectId, testCaseId, body, signal)).rejects.toThrow("Mismatched annotation");
  request.mockResolvedValueOnce(undefined);
  await expect(deleteCaseAnnotation(projectId, testCaseId, id, signal)).resolves.toBeUndefined();
  expect(request).toHaveBeenLastCalledWith(
    expect.objectContaining({ path: path + "/" + id, method: "DELETE", signal }),
  );
});
