import { createTenantDb, type PrismaClient } from "@testpulse/db";
import {
  type AnalyticsDailyPoint,
  AnalyticsDailyQuerySchema,
  AnalyticsDailyResponseSchema,
  analyticsRate,
  ProjectParamsSchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { tenantContextOf } from "../../plugins/tenant-context";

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
  };
}
