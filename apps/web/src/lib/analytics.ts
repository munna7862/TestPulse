import {
  type AnalyticsExportView,
  AnalyticsBranchResponseSchema,
  AnalyticsDailyResponseSchema,
  AnalyticsLeaderboardResponseSchema,
  AnalyticsMttrResponseSchema,
  ApiFailureSchema,
} from "@testpulse/shared";
import { ApiClientError, createApiClient } from "./api-client";

const request = createApiClient();
const DAY_MS = 86_400_000;

/** Ranges the analytics page offers, in whole UTC days ending today. */
export const ANALYTICS_RANGES = [7, 30, 90] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

export interface AnalyticsWindow {
  from: string;
  to: string;
}

export function analyticsDashboardPath(orgSlug: string, projectSlug: string) {
  return `/o/${encodeURIComponent(orgSlug)}/p/${encodeURIComponent(projectSlug)}/analytics`;
}

/** The inclusive UTC day window of `days` days that ends on the UTC day of `now`. */
export function analyticsWindow(days: number, now: Date): AnalyticsWindow {
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const from = new Date(to.getTime() - (days - 1) * DAY_MS);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

export function fetchDailyAnalytics(projectId: string, window: AnalyticsWindow, branch: string, signal: AbortSignal) {
  const query = new URLSearchParams({ from: window.from, to: window.to });
  if (branch.trim()) query.set("branch", branch.trim());
  return request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/analytics/daily?${query}`,
    schema: AnalyticsDailyResponseSchema,
    parseEnvelope: true,
    signal,
  });
}

export function fetchLeaderboards(projectId: string, window: AnalyticsWindow, signal: AbortSignal) {
  const query = new URLSearchParams({ from: window.from, to: window.to });
  return request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/analytics/leaderboards?${query}`,
    schema: AnalyticsLeaderboardResponseSchema,
    parseEnvelope: true,
    signal,
  });
}

export function fetchMttr(projectId: string, window: AnalyticsWindow, signal: AbortSignal) {
  const query = new URLSearchParams({ from: window.from, to: window.to });
  return request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/analytics/mttr?${query}`,
    schema: AnalyticsMttrResponseSchema,
    parseEnvelope: true,
    signal,
  });
}

export interface BranchPair {
  base: string;
  compare: string;
}

export function fetchBranchComparison(
  projectId: string,
  window: AnalyticsWindow,
  pair: BranchPair,
  signal: AbortSignal,
) {
  const query = new URLSearchParams({ from: window.from, to: window.to, base: pair.base, compare: pair.compare });
  return request({
    path: `/api/v1/projects/${encodeURIComponent(projectId)}/analytics/branches?${query}`,
    schema: AnalyticsBranchResponseSchema,
    parseEnvelope: true,
    signal,
  });
}

/** Why a branch pair can't be compared, or null when it can. Mirrors the API's rules. */
export function branchPairProblem(pair: BranchPair): string | null {
  const base = pair.base.trim();
  const compare = pair.compare.trim();
  if (!base || !compare) return "Enter both branch names.";
  if (base === "*" || compare === "*") return "Name a branch; * means all branches.";
  if (base === compare) return "Pick two different branches.";
  return null;
}

/** A resolution time as hours under two days (`5.5 h`) and days above (`3.2 d`); an em dash when unknown. */
export function formatResolution(ms: number | null): string {
  if (ms === null) return "—";
  const hours = ms / 3_600_000;
  return hours < 48 ? `${hours.toFixed(1)} h` : `${(hours / 24).toFixed(1)} d`;
}

/** A change in a 0–1 share as signed percentage points (`+2.5 pts`); an em dash when unknown. */
export function formatRateChange(change: number | null): string {
  if (change === null) return "—";
  const points = change * 100;
  const sign = points > 0 ? "+" : points < 0 ? "−" : "";
  return `${sign}${Math.abs(points).toFixed(1)} pts`;
}

/** A change in duration, signed (`+1.2 s`, `−850 ms`); an em dash when unknown. */
export function formatDurationChange(ms: number | null): string {
  if (ms === null) return "—";
  const sign = ms > 0 ? "+" : ms < 0 ? "−" : "";
  return `${sign}${formatDuration(Math.abs(ms))}`;
}

/** A 0–1 share as a percentage with one decimal, or an em dash when there was nothing to measure. */
export function formatRate(rate: number | null): string {
  return rate === null ? "—" : `${(rate * 100).toFixed(1)}%`;
}

/** A duration in milliseconds as `850 ms`, `12.4 s` or `3m 05s`; an em dash when unknown. */
export function formatDuration(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1_000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)} s`;
  const seconds = Math.round(ms / 1_000);
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** Bar heights from 0 to 1 against the series' largest value; null values stay null (no data that day). */
export function barHeights(values: readonly (number | null)[]): (number | null)[] {
  const max = Math.max(0, ...values.map((value) => value ?? 0));
  return values.map((value) => (value === null ? null : max > 0 ? value / max : 0));
}

export type AnalyticsExportFormat = "csv" | "json";

export interface AnalyticsExportFile {
  blob: Blob;
  filename: string;
}

const EXPORT_TYPES: Record<AnalyticsExportFormat, string> = { csv: "text/csv", json: "application/json" };

/** Download URL of one analytics view; `branch` narrows only the daily view, as the API does. */
export function analyticsExportPath(
  projectId: string,
  window: AnalyticsWindow,
  view: AnalyticsExportView,
  format: AnalyticsExportFormat,
  branch: string,
) {
  const query = new URLSearchParams({ format, view, from: window.from, to: window.to });
  if (view === "daily" && branch.trim()) query.set("branch", branch.trim());
  return `/api/v1/projects/${encodeURIComponent(projectId)}/analytics/export?${query}`;
}

/** The file name from `Content-Disposition`, or a dated fallback when the header is missing or unusable. */
export function exportFilename(
  disposition: string | null,
  view: AnalyticsExportView,
  window: AnalyticsWindow,
  format: AnalyticsExportFormat,
) {
  const named = /filename="([^"/\\]+)"/.exec(disposition ?? "")?.[1];
  return named ?? `testpulse-${view}-${window.from}-to-${window.to}.${format}`;
}

/** Fetches an export as a file; API failures (413 above the row cap, 404 without access) throw `ApiClientError`. */
export async function fetchAnalyticsExport(
  projectId: string,
  window: AnalyticsWindow,
  view: AnalyticsExportView,
  format: AnalyticsExportFormat,
  branch: string,
  signal: AbortSignal,
): Promise<AnalyticsExportFile> {
  const response = await fetch(analyticsExportPath(projectId, window, view, format, branch), {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: { accept: EXPORT_TYPES[format] },
    signal,
  });
  if (!response.ok) {
    const failure = ApiFailureSchema.safeParse(await response.json().catch(() => undefined));
    throw new ApiClientError(
      response.status,
      failure.success ? failure.data.error : { code: "INTERNAL", message: "Could not export analytics." },
    );
  }
  if (response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== EXPORT_TYPES[format]) {
    throw new Error("The server did not return the requested file type.");
  }
  return {
    blob: await response.blob(),
    filename: exportFilename(response.headers.get("content-disposition"), view, window, format),
  };
}
