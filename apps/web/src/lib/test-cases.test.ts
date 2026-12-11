import { expect, it } from "vitest";
import { EMPTY_TEST_CASE_FILTERS, readTestCaseFilters, testCaseFilterSearch, testCasesApiPath } from "./test-cases";

it("[SC-QRY-006] reads only valid filters from the URL and writes them back in a fixed order", () => {
  const filters = readTestCaseFilters(
    new URLSearchParams("label=%20team%3Aauth%20&status=FAILED&q=login%20&flakyState=bogus&quarantined=yes&extra=1"),
  );
  expect(filters).toEqual({ q: "login", status: "failed", flakyState: "", quarantined: "", label: "team:auth" });
  expect(testCaseFilterSearch(filters)).toBe("q=login&status=failed&label=team%3Aauth");
  expect(testCaseFilterSearch(EMPTY_TEST_CASE_FILTERS)).toBe("");
  expect(readTestCaseFilters(new URLSearchParams(`q=${"x".repeat(300)}`)).q).toHaveLength(200);
});

it("[SC-QRY-006] builds the API path with upper-case enums, the cursor and encoded values", () => {
  const filters = { q: "a&b", status: "flaky", flakyState: "suspected", quarantined: "false", label: "" } as const;
  expect(testCasesApiPath("p/1", filters, "c_1")).toBe(
    "/api/v1/projects/p%2F1/test-cases?q=a%26b&status=FLAKY&flakyState=SUSPECTED&quarantined=false&cursor=c_1",
  );
  expect(testCasesApiPath("p", EMPTY_TEST_CASE_FILTERS, null)).toBe("/api/v1/projects/p/test-cases");
});
