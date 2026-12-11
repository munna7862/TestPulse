import { expect, it } from "vitest";
import { scopeTenantArgs, TenantScopeError } from "./tenant-scope";

const scope = { orgId: "org-a", projectId: "project-a" };

it("[SC-ANN-016] scopes the event delegate and blocks nested relations and identity changes", () => {
  expect(scopeTenantArgs("AnnotationMentionEvent", "findMany", { where: { annotationId: "note-a" } }, scope)).toEqual({
    where: { AND: [{ annotationId: "note-a" }, { projectId: "project-a" }] },
  });
  expect(() => scopeTenantArgs("AnnotationMentionEvent", "findMany", {}, { orgId: scope.orgId })).toThrow(
    /missing projectId/,
  );
  for (const [model, include] of [
    ["Annotation", { mentionEvents: true }],
    ["AnnotationMentionEvent", { annotation: true }],
    ["AnnotationMentionEvent", { recipient: true }],
  ] as const) {
    expect(() => scopeTenantArgs(model, "findFirst", { include }, scope)).toThrow(TenantScopeError);
  }
  for (const field of ["projectId", "annotationId", "recipientId", "id", "createdAt"]) {
    expect(() =>
      scopeTenantArgs("AnnotationMentionEvent", "updateMany", { data: { [field]: "not-allowed" } }, scope),
    ).toThrow(/ownership cannot be reassigned/);
  }
  expect(scopeTenantArgs("AnnotationMentionEvent", "updateMany", { data: { domainReceivedAt: null } }, scope)).toEqual({
    where: { projectId: scope.projectId },
    data: { domainReceivedAt: null },
  });
});
