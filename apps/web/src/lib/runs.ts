import { ProjectRunListResponseSchema, RunStatusSchema } from "@testpulse/shared";
import { z } from "zod";
import { createApiClient } from "./api-client";

export interface RunFilters {
  status: z.infer<typeof RunStatusSchema> | "";
  branch: string;
  from: string;
  to: string;
}

export type ProjectRun = z.infer<typeof ProjectRunListResponseSchema>["data"][number];
const dateInput = z.iso.date();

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
  return `/api/v1/projects/${encodeURIComponent(projectId)}/runs${query ? `?${query}` : ""}`;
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
