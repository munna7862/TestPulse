import { expect, it } from "vitest";
import { FlakyReasonsSchema } from "./reasons";

it("[SC-FLK-016] accepts bounded reason types only and no arbitrary failure data", () => {
  expect(
    FlakyReasonsSchema.safeParse([
      { kind: "retry-flakes", count: 1 },
      { kind: "same-commit", count: 2 },
      { kind: "awaiting-clean-passes", count: 0 },
      { kind: "transitions", count: 4, branch: "Release/v1" },
    ]).success,
  ).toBe(true);
  for (const invalid of [
    [{ kind: "retry-flakes", count: 1, failure: "example" }],
    [{ kind: "awaiting-clean-passes", count: 20 }],
    [{ kind: "transitions", count: 100, branch: "main" }],
    Array.from({ length: 24 }, () => ({ kind: "same-commit", count: 1 })),
  ]) {
    expect(FlakyReasonsSchema.safeParse(invalid).success).toBe(false);
  }
});
