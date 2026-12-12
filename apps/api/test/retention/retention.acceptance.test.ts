/**
 * Acceptance s-137 (planning/slices/s-137-retention.md): the daily retention sweep keeps
 * min(project.retentionDays, plan maximum) days of raw runs, deletes older finished runs in chunks, and keeps the
 * daily metrics built from them.
 */
import { createTenantDb, type PrismaClient } from "@testpulse/db";
import { useTestDatabase } from "@testpulse/db/testing";
import type { PlanTier } from "@testpulse/shared";
import { expect, it } from "vitest";
import { rebuildDailyMetrics } from "../../src/queues/daily-metrics";
import { processors } from "../../src/queues/processors";
import { purgeExpiredRuns, sweepExpiredRuns } from "../../src/queues/retention";

const database = useTestDatabase();
const NOW = new Date("2026-12-20T12:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const day = (at: Date) => at.toISOString().slice(0, 10);

async function seedProject(db: PrismaClient, slug: string, planTier: PlanTier, retentionDays: number) {
  const org = await db.organization.create({ data: { name: slug, slug, planTier } });
  const project = await db.project.create({ data: { orgId: org.id, name: slug, slug, retentionDays } });
  const suite = await db.testSuite.create({ data: { projectId: project.id, name: "cart", filePath: "cart.spec.ts" } });
  const testCase = await db.testCase.create({
    data: {
      projectId: project.id,
      suiteId: suite.id,
      identifier: "adds",
      title: "adds",
      titlePath: ["adds"],
      lastStatus: "PASSED",
      lastSeenAt: NOW,
    },
  });
  return { orgId: org.id, projectId: project.id, testCaseId: testCase.id };
}

let runNumber = 0;
async function seedRun(
  db: PrismaClient,
  scope: { projectId: string; testCaseId: string },
  createdAt: Date,
  status: "PASSED" | "RUNNING" = "PASSED",
) {
  runNumber += 1;
  const run = await db.testRun.create({
    data: {
      projectId: scope.projectId,
      runNumber,
      externalRunId: `ci:${runNumber}`,
      branch: "main",
      status,
      commitSha: "abcdef0",
      ciProvider: "github",
      runner: "playwright",
      reporterVersion: "1",
      shardTotal: 1,
      createdAt,
      startedAt: createdAt,
      lastActivityAt: createdAt,
      ...(status === "RUNNING" ? {} : { finishedAt: createdAt, durationMs: 1_000 }),
    },
  });
  await db.testRunShard.create({
    data: { projectId: scope.projectId, runId: run.id, shardIndex: 1 },
  });
  await db.testResult.create({
    data: {
      projectId: scope.projectId,
      runId: run.id,
      testCaseId: scope.testCaseId,
      status: "PASSED",
      retryCount: 0,
      durationMs: 100,
      shardIndex: 0,
      createdAt,
    },
  });
  return run.id;
}

it("[SC-PLAN-004] a Free project set to 30 days keeps 7 days of runs and keeps the daily metrics of deleted runs", async () => {
  const { db } = database;
  const free = await seedProject(db, "retention-free", "FREE", 30);
  const pro = await seedProject(db, "retention-pro", "PRO", 30);
  const shortPro = await seedProject(db, "retention-short", "PRO", 3);

  const freeOld = await seedRun(db, free, daysAgo(8));
  const freeKept = await seedRun(db, free, daysAgo(6));
  const freeStuck = await seedRun(db, free, daysAgo(9), "RUNNING");
  const proKept = await seedRun(db, pro, daysAgo(8));
  const proOld = await seedRun(db, pro, daysAgo(31));
  const shortOld = await seedRun(db, shortPro, daysAgo(4));

  const freeScope = { orgId: free.orgId, projectId: free.projectId };
  await rebuildDailyMetrics(db, [day(daysAgo(8))], freeScope);
  const metricsBefore = await createTenantDb(db, freeScope).projectDailyMetric.findMany({
    where: { date: new Date(`${day(daysAgo(8))}T00:00:00.000Z`) },
    select: { branch: true, runCount: true, resultCount: true },
    orderBy: { branch: "asc" },
  });
  expect(metricsBefore).toEqual([
    { branch: "*", runCount: 1, resultCount: 1 },
    { branch: "main", runCount: 1, resultCount: 1 },
  ]);

  await processors["system.retention-sweep"]({}, {
    db,
    now: () => NOW,
  } as unknown as Parameters<(typeof processors)["system.retention-sweep"]>[1]);

  const remaining = await db.testRun.findMany({ select: { id: true }, orderBy: { id: "asc" } });
  expect(remaining.map((run) => run.id).sort()).toEqual([freeKept, freeStuck, proKept].sort());
  expect(await db.testResult.count({ where: { runId: { in: [freeOld, proOld, shortOld] } } })).toBe(0);
  expect(await db.testRunShard.count({ where: { runId: { in: [freeOld, proOld, shortOld] } } })).toBe(0);
  expect(await db.testCase.count()).toBe(3);

  // The day's metrics survive the sweep, and rebuilding that day from the now-missing raw data keeps them.
  const tenant = createTenantDb(db, freeScope);
  const date = new Date(`${day(daysAgo(8))}T00:00:00.000Z`);
  const metricsAfter = () =>
    tenant.projectDailyMetric.findMany({
      where: { date },
      select: { branch: true, runCount: true, resultCount: true },
      orderBy: { branch: "asc" },
    });
  expect(await metricsAfter()).toEqual(metricsBefore);
  expect(await tenant.testCaseDailyMetric.count({ where: { date } })).toBe(1);
  await rebuildDailyMetrics(db, [day(daysAgo(8))], freeScope);
  expect(await metricsAfter()).toEqual(metricsBefore);
  expect(await tenant.testCaseDailyMetric.count({ where: { date } })).toBe(1);

  // Running the sweep again finds nothing new.
  expect(await sweepExpiredRuns(db, NOW)).toEqual({ projects: 0, runsDeleted: 0, resultsDeleted: 0 });
});

it("[SC-PLAN-004] deletes many results in chunks, only in the given project, and skips deleted projects", async () => {
  const { db } = database;
  const target = await seedProject(db, "retention-chunks", "FREE", 7);
  const neighbour = await seedProject(db, "retention-neighbour", "FREE", 7);
  const gone = await seedProject(db, "retention-gone", "FREE", 7);
  await db.project.update({ where: { id: gone.projectId }, data: { deletedAt: NOW } });

  const bigRun = await seedRun(db, target, daysAgo(10));
  const suite = await db.testSuite.findFirstOrThrow({ where: { projectId: target.projectId } });
  await db.testCase.createMany({
    data: Array.from({ length: 2_100 }, (_, i) => ({
      projectId: target.projectId,
      suiteId: suite.id,
      identifier: `case-${i}`,
      title: `case ${i}`,
      titlePath: [`case ${i}`],
      lastStatus: "PASSED" as const,
      lastSeenAt: NOW,
    })),
  });
  const cases = await db.testCase.findMany({
    where: { projectId: target.projectId, identifier: { startsWith: "case-" } },
    select: { id: true },
  });
  await db.testResult.createMany({
    data: cases.map((testCase) => ({
      projectId: target.projectId,
      runId: bigRun,
      testCaseId: testCase.id,
      status: "PASSED" as const,
      retryCount: 0,
      durationMs: 10,
      shardIndex: 0,
      createdAt: daysAgo(10),
    })),
  });
  const neighbourOld = await seedRun(db, neighbour, daysAgo(10));
  const goneOld = await seedRun(db, gone, daysAgo(10));

  const deleted = await purgeExpiredRuns(db, { orgId: target.orgId, projectId: target.projectId }, daysAgo(7));
  expect(deleted).toEqual({ runsDeleted: 1, resultsDeleted: 2_101 });
  expect(await db.testRun.count({ where: { id: neighbourOld } })).toBe(1);

  // A target that names another org's project matches nothing.
  expect(await purgeExpiredRuns(db, { orgId: target.orgId, projectId: neighbour.projectId }, daysAgo(7))).toEqual({
    runsDeleted: 0,
    resultsDeleted: 0,
  });
  expect(await db.testRun.count({ where: { id: neighbourOld } })).toBe(1);

  expect(await sweepExpiredRuns(db, NOW)).toEqual({ projects: 1, runsDeleted: 1, resultsDeleted: 1 });
  expect(await db.testRun.count({ where: { id: neighbourOld } })).toBe(0);
  // The soft-deleted project waits for the purge job instead.
  expect(await db.testRun.count({ where: { id: goneOld } })).toBe(1);
});
