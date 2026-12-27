import {
  ProjectRunListResponseSchema,
  ProjectRunResponseSchema,
  RunResultListResponseSchema,
  RunResultResponseSchema,
  RunStatusSchema,
} from "@testpulse/shared";
import { z } from "zod";
import { createApiClient } from "./api-client";

export interface RunFilters {
  status: z.infer<typeof RunStatusSchema> | "";
  branch: string;
  from: string;
  to: string;
}

export type ProjectRun = z.infer<typeof ProjectRunListResponseSchema>["data"][number];
export type RunResult = z.infer<typeof RunResultListResponseSchema>["data"][number];
const dateInput = z.iso.date();

const runStatusBadges = {
  RUNNING: { status: "running" },
  PASSED: { status: "passed" },
  FAILED: { status: "failed" },
  CANCELLED: { status: "skipped", label: "Cancelled" },
  TIMED_OUT: { status: "skipped", label: "Timed out" },
} as const;

export function runStatusBadge(status: ProjectRun["status"]) {
  return runStatusBadges[status];
}

export function reportedRunCount(run: Pick<ProjectRun, "status" | "expectedTestCount" | "counters">): string {
  const { total } = run.counters;
  return run.status === "RUNNING" && run.expectedTestCount !== null
    ? `${total} of ${run.expectedTestCount} reported`
    : `${total} ${total === 1 ? "result" : "results"}`;
}

/**
 * Failed count for a run, with failures of quarantined tests shown apart from new ones
 * ("1 new, 2 known (quarantined)"), so a known failure doesn't read as a regression.
 */
export function runFailureSummary(counters: Pick<ProjectRun["counters"], "failed" | "quarantinedFailed">): string {
  const known = Math.min(counters.quarantinedFailed, counters.failed);
  if (known === 0) return `${counters.failed} failed`;
  return `${counters.failed - known} new, ${known} known (quarantined)`;
}

export function runDashboardPath(orgSlug: string, projectSlug: string, runNumber: number): string {
  return `/o/${encodeURIComponent(orgSlug)}/p/${encodeURIComponent(projectSlug)}/runs/${runNumber}`;
}

function runsApiPath(projectId: string): string {
  return `/api/v1/projects/${encodeURIComponent(projectId)}/runs`;
}

export function readRunFilters(search: Pick<URLSearchParams, "get">): RunFilters {
  return {
    status: RunStatusSchema.safeParse(search.get("status")?.toUpperCase()).data ?? "",
    branch: (search.get("branch") ?? "").slice(0, 255).replaceAll("\0", ""),
    from: dateInput.safeParse(search.get("from")).data ?? "",
    to: dateInput.safeParse(search.get("to")).data ?? "",
  };
}

export function runFilterSearch(filters: RunFilters): string {
  const search = new URLSearchParams();
  if (filters.status) search.set("status", filters.status.toLowerCase());
  if (filters.branch) search.set("branch", filters.branch);
  if (filters.from) search.set("from", filters.from);
  if (filters.to) search.set("to", filters.to);
  return search.toString();
}

export function isReversedRunRange({ from, to }: RunFilters): boolean {
  return Boolean(from && to && from > to);
}

export function projectRunsPath(projectId: string, filters: RunFilters, cursor: string | null): string {
  const search = new URLSearchParams();
  if (filters.status) search.set("status", filters.status);
  if (filters.branch) search.set("branch", filters.branch);
  if (filters.from) search.set("from", `${filters.from}T00:00:00.000Z`);
  if (filters.to) search.set("to", `${filters.to}T23:59:59.999Z`);
  if (cursor) search.set("cursor", cursor);
  const query = search.toString();
  return `${runsApiPath(projectId)}${query ? `?${query}` : ""}`;
}

const request = createApiClient();

export function listProjectRuns(projectId: string, filters: RunFilters, cursor: string | null, signal: AbortSignal) {
  return request({
    path: projectRunsPath(projectId, filters, cursor),
    schema: ProjectRunListResponseSchema,
    parseEnvelope: true,
    signal,
  });
}

const runningNowLimit = 3;

export function runningProjectRunsPath(projectId: string): string {
  return `${runsApiPath(projectId)}?status=RUNNING&limit=${runningNowLimit}`;
}

export async function listRunningProjectRuns(projectId: string, signal: AbortSignal) {
  const snapshot = await request({
    path: runningProjectRunsPath(projectId),
    schema: ProjectRunListResponseSchema,
    parseEnvelope: true,
    signal,
  });
  if (snapshot.data.some((run) => run.projectId !== projectId)) throw new Error("Mismatched run project");
  return {
    ...snapshot,
    data: snapshot.data.filter((run) => run.status === "RUNNING").slice(0, runningNowLimit),
  };
}

export function getProjectRun(projectId: string, runNumber: number, signal: AbortSignal) {
  return request({
    path: `${runsApiPath(projectId)}/${runNumber}?runNumber=${runNumber}`,
    schema: ProjectRunResponseSchema,
    parseEnvelope: true,
    signal,
  }).then(({ data }) => data);
}

export function listRunResults(
  projectId: string,
  runId: string,
  cursor: string | null,
  signal: AbortSignal,
  status = "",
) {
  const params = new URLSearchParams();
  if (cursor) params.set("cursor", cursor);
  if (status) params.set("status", status);
  const query = params.size ? `?${params}` : "";
  return request({
    path: `${runsApiPath(projectId)}/${encodeURIComponent(runId)}/results${query}`,
    schema: RunResultListResponseSchema,
    parseEnvelope: true,
    signal,
  });
}

export function getRunResult(projectId: string, runId: string, resultId: string, signal: AbortSignal) {
  return request({
    path: `${runsApiPath(projectId)}/${encodeURIComponent(runId)}/results/${encodeURIComponent(resultId)}`,
    schema: RunResultResponseSchema,
    parseEnvelope: true,
    signal,
  }).then(({ data }) => data);
}
