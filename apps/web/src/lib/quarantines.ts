import {
  ApiFailureSchema,
  BulkQuarantineBodySchema,
  BulkQuarantineResponseSchema,
  ProjectQuarantineParamsSchema,
  QuarantineDetailResponseSchema,
  QuarantineListQuerySchema,
  QuarantineListResponseSchema,
  QuarantineMetricsResponseSchema,
  QuarantineStatusSchema,
  type QuarantineListQuery,
  type QuarantineStatus,
} from "@testpulse/shared";
import type { z } from "zod";
import { ApiClientError, createApiClient } from "./api-client";

const request = createApiClient();
export type QuarantineView = "open" | "closed";
export type QuarantineFilters = Pick<QuarantineListQuery, "status" | "assigneeId" | "escalated" | "overdue">;
export type QuarantineViewOptions = QuarantineFilters & { view: QuarantineView };
export const quarantineGroups: Record<QuarantineView, readonly QuarantineStatus[]> = {
  open: ["ACTIVE", "INVESTIGATING"],
  closed: ["RESOLVED", "DISMISSED"],
};

export function quarantineDashboardPath(orgSlug: string, projectSlug: string) {
  return `/o/${encodeURIComponent(orgSlug)}/p/${encodeURIComponent(projectSlug)}/quarantines`;
}

export function readQuarantineView(params: Record<string, unknown>): QuarantineViewOptions {
  const view = params.view === "closed" ? "closed" : "open";
  const status = QuarantineStatusSchema.safeParse(params.status);
  const { assigneeId, escalated, overdue } = QuarantineListQuerySchema.shape;
  return {
    view,
    status: status.success && quarantineGroups[view].includes(status.data) ? status.data : undefined,
    assigneeId: assigneeId.safeParse(params.assigneeId).data,
    escalated: escalated.safeParse(params.escalated).data,
    overdue: overdue.safeParse(params.overdue).data,
  };
}

function filterParams(filters: QuarantineFilters) {
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.assigneeId) params.set("assigneeId", filters.assigneeId);
  if (filters.escalated !== undefined) params.set("escalated", String(filters.escalated));
  if (filters.overdue !== undefined) params.set("overdue", String(filters.overdue));
  return params;
}

export function quarantineViewPath(base: string, options: QuarantineViewOptions) {
  const params = new URLSearchParams(options.view === "closed" ? { view: "closed" } : {});
  const filters = filterParams({
    ...options,
    status: options.status && quarantineGroups[options.view].includes(options.status) ? options.status : undefined,
  });
  for (const [key, value] of filters) params.set(key, value);
  return params.size ? `${base}?${params}` : base;
}

export async function listProjectQuarantines(
  projectId: string,
  status: QuarantineStatus,
  cursor: string | null,
  signal: AbortSignal,
  filters: Omit<QuarantineFilters, "status"> = {},
) {
  const params = filterParams({ ...filters, status });
  if (cursor) params.set("cursor", cursor);
  const page = await request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/quarantines?${params}`,
    schema: QuarantineListResponseSchema,
    parseEnvelope: true,
    signal,
  });
  if (page.data.some((row) => row.projectId !== projectId || row.status !== status)) {
    throw new Error("Mismatched quarantine page");
  }
  return page;
}

export type BulkQuarantineBody = z.input<typeof BulkQuarantineBodySchema>;

export async function changeProjectQuarantines(projectId: string, body: BulkQuarantineBody, signal: AbortSignal) {
  const payload = BulkQuarantineBodySchema.parse(body);
  const result = await request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/quarantines/bulk`,
    method: "POST",
    schema: BulkQuarantineResponseSchema,
    parseEnvelope: true,
    body: payload,
    signal,
  });
  const { quarantineIds } = payload;
  if (
    result.data.length !== quarantineIds.length ||
    result.data.some((item, index) => item.id !== quarantineIds[index])
  ) {
    throw new Error("Mismatched bulk quarantine response");
  }
  return result.data;
}

export async function fetchQuarantineCsv(projectId: string, filters: QuarantineFilters, signal: AbortSignal) {
  const params = filterParams(filters);
  const query = params.size ? `?${params}` : "";
  const response = await fetch(`/api/v1/projects/${encodeURIComponent(projectId)}/quarantines/export.csv${query}`, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: { accept: "text/csv" },
    signal,
  });
  if (!response.ok) {
    const failure = ApiFailureSchema.safeParse(await response.json().catch(() => undefined));
    throw new ApiClientError(
      response.status,
      failure.success ? failure.data.error : { code: "INTERNAL", message: "Could not export quarantines." },
    );
  }
  if (response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "text/csv") {
    throw new Error("The server did not return a CSV file.");
  }
  return response.blob();
}

export function quarantineHistoryPath(orgSlug: string, projectSlug: string, quarantineId: string): string | null {
  if (!ProjectQuarantineParamsSchema.shape.quarantineId.safeParse(quarantineId).success) return null;
  return `${quarantineDashboardPath(orgSlug, projectSlug)}/${quarantineId.toLowerCase()}`;
}

export async function readProjectQuarantine(
  projectId: string,
  quarantineId: string,
  cursor: string | null,
  signal: AbortSignal,
) {
  const params = cursor ? `?${new URLSearchParams({ cursor })}` : "";
  const result = await request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/quarantines/${encodeURIComponent(quarantineId)}${params}`,
    schema: QuarantineDetailResponseSchema,
    parseEnvelope: true,
    signal,
  });
  if (result.data.projectId !== projectId || result.data.id !== quarantineId) {
    throw new Error("Mismatched quarantine record");
  }
  return result;
}

export async function readQuarantineMetrics(projectId: string, signal: AbortSignal) {
  const response = await request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/quarantines/metrics`,
    schema: QuarantineMetricsResponseSchema,
    parseEnvelope: true,
    signal,
  });
  return response.data;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** A mean duration in words, or a dash when there is nothing to average. */
export function formatQuarantineDuration(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < HOUR_MS) return "under 1 hour";
  if (ms < DAY_MS) {
    const hours = Math.round(ms / HOUR_MS);
    return hours === 24 ? "1 day" : `${hours} ${hours === 1 ? "hour" : "hours"}`;
  }
  const days = Math.round((ms / DAY_MS) * 10) / 10;
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** A 0–1 rate as a whole percentage, or a dash when nothing has closed yet. */
export function formatQuarantineRate(rate: number | null): string {
  return rate === null ? "—" : `${Math.round(rate * 100)}%`;
}
