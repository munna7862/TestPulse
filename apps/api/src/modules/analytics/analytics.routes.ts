import { createTenantDb, type LeaderboardRow, type PrismaClient, readLeaderboard } from "@testpulse/db";
import {
  type AnalyticsDailyPoint,
  AnalyticsDailyQuerySchema,
  AnalyticsDailyResponseSchema,
  AnalyticsLeaderboardQuerySchema,
  AnalyticsLeaderboardResponseSchema,
  type LeaderboardEntry,
  analyticsRate,
  ProjectParamsSchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { projectIdOf, tenantContextOf } from "../../plugins/tenant-context";

const DAY_MS = 86_400_000;

function emptyDay(date: string): AnalyticsDailyPoint {
  return {
    date,
    runCount: 0,
    passedRunCount: 0,
    failedRunCount: 0,
    runPassRate: null,
    resultCount: 0,
    passedResultCount: 0,
    failedResultCount: 0,
    flakyResultCount: 0,
    skippedResultCount: 0,
    testPassRate: null,
    avgRunDurationMs: null,
    p95RunDurationMs: null,
  };
}

function leaderboardEntry(row: LeaderboardRow, index: number): LeaderboardEntry {
  const day = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);
  return {
    rank: index + 1,
    testCaseId: row.testCaseId,
    title: row.title,
    resultCount: row.resultCount,
    failedCount: row.failedCount,
    flakyCount: row.flakyCount,
    failureRate: analyticsRate(row.failedCount, row.resultCount),
    avgDurationMs: row.avgDurationMs,
    lastFailedOn: day(row.lastFailedOn),
    lastFlakyOn: day(row.lastFlakyOn),
    flakyScore: row.flakyScore,
  };
}

/** Analytics read pre-computed daily rows only (P08-S01 task 5), so they stay fast on large projects. */
export function analyticsRoutes(db: PrismaClient): FastifyPluginAsyncZod {
  return async (app) => {
    app.get("/api/v1/projects/:projectId/analytics/daily", {
      schema: {
        params: ProjectParamsSchema,
        querystring: AnalyticsDailyQuerySchema,
        response: { 200: AnalyticsDailyResponseSchema },
      },
      handler: async (request) => {
        const { from, to, branch } = request.query;
        const start = new Date(`${from}T00:00:00.000Z`);
        const end = new Date(`${to}T00:00:00.000Z`);
        const rows = await createTenantDb(db, tenantContextOf(request)).projectDailyMetric.findMany({
          where: { branch, date: { gte: start, lte: end } },
          orderBy: { date: "asc" },
        });
        const byDay = new Map(rows.map((row) => [row.date.toISOString().slice(0, 10), row]));
        const days: AnalyticsDailyPoint[] = [];
        // A day with no row had no finished runs on that branch (or has not been aggregated yet): report zeros.
        for (let at = start.getTime(); at <= end.getTime(); at += DAY_MS) {
          const date = new Date(at).toISOString().slice(0, 10);
          const row = byDay.get(date);
          if (!row) {
            days.push(emptyDay(date));
            continue;
          }
          const ran = row.resultCount - row.skippedResultCount;
          days.push({
            date,
            runCount: row.runCount,
            passedRunCount: row.passedRunCount,
            failedRunCount: row.failedRunCount,
            runPassRate: analyticsRate(row.passedRunCount, row.runCount),
            resultCount: row.resultCount,
            passedResultCount: row.passedResultCount,
            failedResultCount: row.failedResultCount,
            flakyResultCount: row.flakyResultCount,
            skippedResultCount: row.skippedResultCount,
            testPassRate: analyticsRate(row.passedResultCount, ran),
            avgRunDurationMs: row.avgRunDurationMs,
            p95RunDurationMs: row.p95RunDurationMs,
          });
        }
        return { success: true as const, data: { branch, from, to, days } };
      },
    });

    app.get("/api/v1/projects/:projectId/analytics/leaderboards", {
      schema: {
        params: ProjectParamsSchema,
        querystring: AnalyticsLeaderboardQuerySchema,
        response: { 200: AnalyticsLeaderboardResponseSchema },
      },
      handler: async (request) => {
        const { from, to, limit } = request.query;
        const ctx = tenantContextOf(request);
        const scope = { orgId: ctx.orgId, projectId: projectIdOf(ctx) };
        const [failing, slowest, flakiest] = await createTenantDb(db, ctx).$transaction(async (tx) => [
          await readLeaderboard(tx, scope, { from, to }, "failing", limit),
          await readLeaderboard(tx, scope, { from, to }, "slowest", limit),
          await readLeaderboard(tx, scope, { from, to }, "flakiest", limit),
        ]);
        return {
          success: true as const,
          data: {
            from,
            to,
            failing: failing.map(leaderboardEntry),
            slowest: slowest.map(leaderboardEntry),
            flakiest: flakiest.map(leaderboardEntry),
          },
        };
      },
    });
  };
}
