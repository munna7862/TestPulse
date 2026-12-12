import { AnalyticsDailyResponseSchema, AnalyticsLeaderboardResponseSchema } from "@testpulse/shared";
import { createApiClient } from "./api-client";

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
