import { expect, it } from "vitest";
import { scopeTenantArgs, TenantScopeError } from "./tenant-scope";

it("[SC-ANN-010] only accesses annotations through their project-scoped delegate and never reassigns ownership", () => {
  const scope = { orgId: "org-a", projectId: "project-a" };
  expect(scopeTenantArgs("Annotation", "findMany", { where: { testCaseId: "case-a" } }, scope)).toEqual({
    where: { AND: [{ testCaseId: "case-a" }, { projectId: "project-a" }] },
  });
  expect(() => scopeTenantArgs("TestCase", "findFirst", { include: { annotations: true } }, scope)).toThrow(
    TenantScopeError,
  );
  expect(() =>
    scopeTenantArgs("Annotation", "create", { data: { testCase: { connect: { id: "case-a" } } } }, scope),
  ).toThrow(TenantScopeError);
  expect(() => scopeTenantArgs("Annotation", "findFirst", { include: { author: true } }, scope)).toThrow(
    TenantScopeError,
  );
  for (const field of ["projectId", "testCaseId", "authorId"]) {
    expect(() => scopeTenantArgs("Annotation", "updateMany", { data: { [field]: "different-id" } }, scope)).toThrow(
      TenantScopeError,
    );
  }
});
