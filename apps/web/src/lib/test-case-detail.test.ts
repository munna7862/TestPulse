import { expect, it } from "vitest";
import { addLabel, testCaseDashboardPath } from "./test-case-detail";

it("only builds a case link with a valid ID and keeps each workspace slug in its own path segment", () => {
  const id = "01950000-0000-7000-8000-000000000221";
  expect(testCaseDashboardPath("example", "browser", id)).toBe(`/o/example/p/browser/tests/${id}`);
  expect(testCaseDashboardPath("a/b", "c?d", id)).toBe(`/o/a%2Fb/p/c%3Fd/tests/${id}`);
  expect(testCaseDashboardPath("example", "browser", "not-a-case-id")).toBeNull();
});

it("[SC-ANN-005] adds a trimmed label and explains duplicates, blanks, long labels and the per-case limit", () => {
  expect(addLabel(["slow"], "  team:auth ")).toEqual({ labels: ["slow", "team:auth"] });
  expect(addLabel(["slow"], "slow")).toEqual({ error: "“slow” is already applied." });
  expect(addLabel([], "   ")).toEqual({ error: "Labels can't be empty." });
  expect(addLabel([], "x".repeat(51))).toEqual({ error: "Labels can have at most 50 characters." });
  expect(addLabel([], "bad\u0007label")).toEqual({ error: "Labels can't contain control characters." });
  const full = Array.from({ length: 20 }, (_, index) => `label-${index}`);
  expect(addLabel(full, "one-more")).toEqual({ error: "A test case can have at most 20 labels." });
});
