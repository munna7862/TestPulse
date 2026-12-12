import { FlakyStateSchema, ResultStatusSchema, TestCaseListResponseSchema } from "@testpulse/shared";
import { createApiClient } from "./api-client";

export interface TestCaseFilters {
  q: string;
  status: string;
  flakyState: string;
  quarantined: "" | "true" | "false";
  label: string;
}

export const EMPTY_TEST_CASE_FILTERS: TestCaseFilters = {
  q: "",
  status: "",
  flakyState: "",
  quarantined: "",
  label: "",
};

export const statusOptions = [
  ["", "Any result"],
  ["failed", "Failed"],
  ["passed", "Passed"],
  ["flaky", "Passed on retry"],
  ["skipped", "Skipped"],
] as const;

export const flakyOptions = [
  ["", "Any state"],
  ["flaky", "Confirmed flaky"],
  ["suspected", "Suspected flaky"],
  ["stable", "Stable"],
] as const;

export const quarantineOptions = [
  ["", "Quarantined or not"],
  ["true", "Quarantined"],
  ["false", "Not quarantined"],
] as const;

const text = (value: string | null) => (value ?? "").replaceAll("\0", "").trim().slice(0, 200);

export function testCasesDashboardPath(orgSlug: string, projectSlug: string): string {
  return `/o/${encodeURIComponent(orgSlug)}/p/${encodeURIComponent(projectSlug)}/tests`;
}

/** Reads filters from the page URL, dropping anything the API would reject. */
export function readTestCaseFilters(search: Pick<URLSearchParams, "get">): TestCaseFilters {
  const quarantined = search.get("quarantined");
  return {
    q: text(search.get("q")),
    status: ResultStatusSchema.safeParse(search.get("status")?.toUpperCase()).success
      ? (search.get("status") ?? "").toLowerCase()
      : "",
    flakyState: FlakyStateSchema.safeParse(search.get("flakyState")?.toUpperCase()).success
      ? (search.get("flakyState") ?? "").toLowerCase()
      : "",
    quarantined: quarantined === "true" || quarantined === "false" ? quarantined : "",
    label: text(search.get("label")),
  };
}

/** The page URL's query for these filters, in a fixed order. */
export function testCaseFilterSearch(filters: TestCaseFilters): string {
  const search = new URLSearchParams();
  for (const key of ["q", "status", "flakyState", "quarantined", "label"] as const) {
    if (filters[key]) search.set(key, filters[key]);
  }
  return search.toString();
}

export function testCasesApiPath(projectId: string, filters: TestCaseFilters, cursor: string | null): string {
  const search = new URLSearchParams();
  if (filters.q) search.set("q", filters.q);
  if (filters.status) search.set("status", filters.status.toUpperCase());
  if (filters.flakyState) search.set("flakyState", filters.flakyState.toUpperCase());
  if (filters.quarantined) search.set("quarantined", filters.quarantined);
  if (filters.label) search.set("label", filters.label);
  if (cursor) search.set("cursor", cursor);
  const query = search.toString();
  return `/api/v1/projects/${encodeURIComponent(projectId)}/test-cases${query ? `?${query}` : ""}`;
}

const request = createApiClient();

export async function listTestCases(
  projectId: string,
  filters: TestCaseFilters,
  cursor: string | null,
  signal: AbortSignal,
) {
  const page = await request({
    path: testCasesApiPath(projectId, filters, cursor),
    schema: TestCaseListResponseSchema,
    parseEnvelope: true,
    signal,
  });
  if (page.data.some((row) => row.projectId !== projectId)) throw new Error("Mismatched test case project");
  return page;
}
