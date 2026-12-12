import {
  createTenantDb,
  type LeaderboardRow,
  type MttrWeekRow,
  type PrismaClient,
  readLeaderboard,
  readMttrWeeks,
} from "@testpulse/db";
import {
  AnalyticsBranchQuerySchema,
  AnalyticsBranchResponseSchema,
  type AnalyticsDailyPoint,
  AnalyticsDailyQuerySchema,
  AnalyticsDailyResponseSchema,
  AnalyticsExportQuerySchema,
  AnalyticsLeaderboardQuerySchema,
  AnalyticsLeaderboardResponseSchema,
  AnalyticsMttrQuerySchema,
  AnalyticsMttrResponseSchema,
  type BranchTotals,
  type LeaderboardEntry,
  analyticsRate,
  ProjectParamsSchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { projectIdOf, tenantContextOf } from "../../plugins/tenant-context";
import { prepareAnalyticsExport } from "./analytics-export.service";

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

type DailyRow = {
  branch: string;
  runCount: number;
  passedRunCount: number;
  failedRunCount: number;
  resultCount: number;
  passedResultCount: number;
  failedResultCount: number;
  flakyResultCount: number;
  skippedResultCount: number;
  avgRunDurationMs: number | null;
};

/** Sums one branch's daily rows; the average duration weights each day's average by that day's run count. */
export function branchTotals(branch: string, rows: DailyRow[]): BranchTotals {
  const own = rows.filter((row) => row.branch === branch);
  const sum = (pick: (row: DailyRow) => number) => own.reduce((total, row) => total + pick(row), 0);
  const timed = own.filter((row) => row.avgRunDurationMs !== null && row.runCount > 0);
  const timedRuns = timed.reduce((total, row) => total + row.runCount, 0);
  const resultCount = sum((row) => row.resultCount);
  return {
    branch,
    daysWithRuns: own.filter((row) => row.runCount > 0).length,
    runCount: sum((row) => row.runCount),
    passedRunCount: sum((row) => row.passedRunCount),
    failedRunCount: sum((row) => row.failedRunCount),
    runPassRate: analyticsRate(
      sum((row) => row.passedRunCount),
      sum((row) => row.runCount),
    ),
    resultCount,
    failedResultCount: sum((row) => row.failedResultCount),
    flakyResultCount: sum((row) => row.flakyResultCount),
    testPassRate: analyticsRate(
      sum((row) => row.passedResultCount),
      resultCount - sum((row) => row.skippedResultCount),
    ),
    avgRunDurationMs:
      timedRuns > 0
        ? Math.round(timed.reduce((total, row) => total + (row.avgRunDurationMs ?? 0) * row.runCount, 0) / timedRuns)
        : null,
  };
}

const difference = (a: number | null, b: number | null) =>
  a === null || b === null ? null : Math.round((b - a) * 10_000) / 10_000;

const isoDay = (value: Date) => value.toISOString().slice(0, 10);

/** Every ISO week (Monday, UTC) that overlaps the window, filled from the weekly rows; weeks without closings are zeros. */
export function mttrWeeks(from: string, to: string, rows: MttrWeekRow[]) {
  const byWeek = new Map(rows.flatMap((row) => (row.weekStart ? [[isoDay(row.weekStart), row] as const] : [])));
  const start = new Date(`${from}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  const end = Date.parse(`${to}T00:00:00.000Z`);
  const weeks = [];
  for (let at = start.getTime(); at <= end; at += 7 * DAY_MS) {
    const weekStart = isoDay(new Date(at));
    const row = byWeek.get(weekStart);
    weeks.push({
      weekStart,
      resolvedCount: row?.resolvedCount ?? 0,
      meanResolutionMs: row?.meanResolutionMs ?? null,
      medianResolutionMs: row?.medianResolutionMs ?? null,
      dismissedCount: row?.dismissedCount ?? 0,
    });
  }
  return weeks;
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
    app.get("/api/v1/projects/:projectId/analytics/mttr", {
      schema: {
        params: ProjectParamsSchema,
        querystring: AnalyticsMttrQuerySchema,
        response: { 200: AnalyticsMttrResponseSchema },
      },
      handler: async (request) => {
        const { from, to } = request.query;
        const ctx = tenantContextOf(request);
        const scope = { orgId: ctx.orgId, projectId: projectIdOf(ctx) };
        const rows = await createTenantDb(db, ctx).$transaction((tx) => readMttrWeeks(tx, scope, { from, to }));
        const total = rows.find((row) => row.weekStart === null);
        return {
          success: true as const,
          data: {
            from,
            to,
            resolvedCount: total?.resolvedCount ?? 0,
            meanResolutionMs: total?.meanResolutionMs ?? null,
            medianResolutionMs: total?.medianResolutionMs ?? null,
            dismissedCount: total?.dismissedCount ?? 0,
            weeks: mttrWeeks(from, to, rows),
          },
        };
      },
    });

    app.get("/api/v1/projects/:projectId/analytics/branches", {
      schema: {
        params: ProjectParamsSchema,
        querystring: AnalyticsBranchQuerySchema,
        response: { 200: AnalyticsBranchResponseSchema },
      },
      handler: async (request) => {
        const { from, to, base, compare } = request.query;
        const rows = await createTenantDb(db, tenantContextOf(request)).projectDailyMetric.findMany({
          where: {
            branch: { in: [base, compare] },
            date: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) },
          },
        });
        const a = branchTotals(base, rows);
        const b = branchTotals(compare, rows);
        return {
          success: true as const,
          data: {
            from,
            to,
            base: a,
            compare: b,
            difference: {
              runPassRate: difference(a.runPassRate, b.runPassRate),
              testPassRate: difference(a.testPassRate, b.testPassRate),
              avgRunDurationMs:
                a.avgRunDurationMs === null || b.avgRunDurationMs === null
                  ? null
                  : b.avgRunDurationMs - a.avgRunDurationMs,
            },
          },
        };
      },
    });
    app.get("/api/v1/projects/:projectId/analytics/export", {
      schema: { params: ProjectParamsSchema, querystring: AnalyticsExportQuerySchema },
      handler: async (request, reply) => {
        const ctx = tenantContextOf(request);
        const scope = { orgId: ctx.orgId, projectId: projectIdOf(ctx), userId: ctx.userId };
        const file = await prepareAnalyticsExport(db, scope, request.query);
        return reply
          .type(file.contentType)
          .header("Content-Disposition", `attachment; filename="${file.filename}"`)
          .header("Cache-Control", "private, no-store")
          .header("X-Content-Type-Options", "nosniff")
          .send(file.body);
      },
    });
  };
}
