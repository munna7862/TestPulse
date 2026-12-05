import { describe, expect, it } from "vitest";
import { ResultsBatchBodySchema } from "./ingest";

const result = {
  titlePath: ["suite", "passes"],
  filePath: "tests/example.spec.ts",
  status: "passed",
  retryCount: 0,
  durationMs: 1,
};
const batch = { batchId: "01999999-0000-7000-8000-000000000000", shardIndex: 1, results: [result] };

describe("results batch schema", () => {
  it("[SC-ING-011] normalizes Windows paths and preserves valid Unicode", () => {
    const reported = { ...result, filePath: "tests\\example.spec.ts", titlePath: ["passes 🚀"] };
    expect(ResultsBatchBodySchema.parse({ ...batch, results: [reported] }).results).toEqual([
      { ...reported, filePath: result.filePath },
    ]);
  });

  it.each([
    "/tests/example.spec.ts",
    "C:\\tests\\example.spec.ts",
    "tests/../example.spec.ts",
    "tests/./example.spec.ts",
  ])("[SC-ING-006] rejects a path outside the repository-relative format (%s)", (filePath) => {
    const parsed = ResultsBatchBodySchema.safeParse({ ...batch, results: [{ ...result, filePath }] });
    expect(parsed.error?.issues).toEqual([expect.objectContaining({ path: ["results", 0, "filePath"] })]);
  });

  it.each(["contains\u0000NUL", "unpaired \uD800 surrogate"])(
    "[SC-ING-006] rejects invalid database text in an individual result",
    (errorMessage) => {
      const parsed = ResultsBatchBodySchema.safeParse({ ...batch, results: [result, { ...result, errorMessage }] });
      expect(parsed.error?.issues).toEqual([expect.objectContaining({ path: ["results", 1, "errorMessage"] })]);
    },
  );

  it("[SC-ING-006] limits the normalized path by UTF-8 bytes", () => {
    const filePath = `${"界".repeat(830)}.spec.ts`;
    expect(ResultsBatchBodySchema.safeParse({ ...batch, results: [{ ...result, filePath }] }).success).toBe(true);
    const parsed = ResultsBatchBodySchema.safeParse({ ...batch, results: [{ ...result, filePath: `界${filePath}` }] });
    expect(parsed.error?.issues).toEqual([expect.objectContaining({ path: ["results", 0, "filePath"] })]);
  });
});
