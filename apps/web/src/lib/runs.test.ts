import { expect, it } from "vitest";
import { isReversedRunRange, projectRunsPath, readRunFilters, runFilterSearch, runningProjectRunsPath } from "./runs";

it("[SC-DASH-003] round-trips URL filters and sends inclusive UTC dates and the cursor to the run API", () => {
  const search = new URLSearchParams({ status: "failed", branch: "release/web", from: "2026-12-01", to: "2026-12-05" });
  const filters = readRunFilters(search);
  expect(runFilterSearch(filters)).toBe(search.toString());
  const path = new URL(projectRunsPath("project-a", filters, "page_2"), "https://example.test");
  expect(path.pathname).toBe("/api/v1/projects/project-a/runs");
  expect(Object.fromEntries(path.searchParams)).toEqual({
    status: "FAILED",
    branch: "release/web",
    from: "2026-12-01T00:00:00.000Z",
    to: "2026-12-05T23:59:59.999Z",
    cursor: "page_2",
  });
});

it("[SC-DASH-003] ignores invalid URL fields and detects a reversed range", () => {
  expect(readRunFilters(new URLSearchParams("status=unknown&from=2026-02-30"))).toEqual({
    status: "",
    branch: "",
    from: "",
    to: "",
  });
  const filters = readRunFilters(new URLSearchParams("from=2026-12-05&to=2026-12-01"));
  expect(isReversedRunRange(filters)).toBe(true);
  expect(isReversedRunRange({ ...filters, to: "" })).toBe(false);
});

it("[SC-DASH-004] uses an independent bounded running query for the active project", () => {
  const url = new URL(runningProjectRunsPath("project/one"), "https://example.test");
  expect(url.pathname).toBe("/api/v1/projects/project%2Fone/runs");
  expect(Object.fromEntries(url.searchParams)).toEqual({ status: "RUNNING", limit: "3" });
});
