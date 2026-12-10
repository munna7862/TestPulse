import { expect, it } from "vitest";
import { testCaseDashboardPath } from "./test-case-detail";

it("only builds a case link with a valid ID and keeps each workspace slug in its own path segment", () => {
  const id = "01950000-0000-7000-8000-000000000221";
  expect(testCaseDashboardPath("example", "browser", id)).toBe(`/o/example/p/browser/tests/${id}`);
  expect(testCaseDashboardPath("a/b", "c?d", id)).toBe(`/o/a%2Fb/p/c%3Fd/tests/${id}`);
  expect(testCaseDashboardPath("example", "browser", "not-a-case-id")).toBeNull();
});
