import { expect, it } from "vitest";
import { ProjectRunListQuerySchema, ProjectRunLookupQuerySchema } from "./runs";

const from = "2026-12-01T00:00:00Z";
const to = "2026-12-02T00:00:00Z";

it("[SC-QRY-001] supports independent and inclusive date bounds", () => {
  expect(ProjectRunListQuerySchema.parse({})).toEqual({ limit: 25 });
  expect(ProjectRunListQuerySchema.parse({ from })).toMatchObject({ from });
  expect(ProjectRunListQuerySchema.parse({ to })).toMatchObject({ to });
  expect(ProjectRunListQuerySchema.parse({ from, to: from })).toMatchObject({ from, to: from });
  expect(ProjectRunListQuerySchema.safeParse({ from: to, to: from }).success).toBe(false);
  expect(ProjectRunListQuerySchema.safeParse({ from: "2026-12-01T00:00:00.0001Z" }).success).toBe(false);
});

it("[SC-QRY-003] accepts only valid explicit project run numbers", () => {
  expect(ProjectRunLookupQuerySchema.parse({ runNumber: "12" })).toEqual({ runNumber: 12 });
  for (const runNumber of ["0", "01", "1e2", "2147483648"]) {
    expect(ProjectRunLookupQuerySchema.safeParse({ runNumber }).success).toBe(false);
  }
});

it("[SC-QRY-002] accepts only the documented limits and cursor format", () => {
  expect(ProjectRunListQuerySchema.parse({ limit: "100", cursor: "abc_123" }).limit).toBe(100);
  for (const limit of ["0", "101", "01", "1.5", "1e2"]) {
    expect(ProjectRunListQuerySchema.safeParse({ limit }).success).toBe(false);
  }
  expect(ProjectRunListQuerySchema.safeParse({ cursor: "YQ==" }).success).toBe(false);
});
