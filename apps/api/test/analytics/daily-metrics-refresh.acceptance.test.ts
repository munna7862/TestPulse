import { createTenantDb, utcDay } from "@testpulse/db";
import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { refreshDailyMetrics } from "../../src/queues/daily-metrics";

const database = useTestDatabase();
const DAY_MS = 86_400_000;
let runNumber = 0;

async function seedRun(projectId: string, status: "PASSED" | "FAILED" | "RUNNING", finishedAt: Date) {
  runNumber++;
  return await database.db.testRun.create({
    data: {
      projectId,
      runNumber,
      externalRunId: `ci:${runNumber}`,
      branch: "main",
      status,
      commitSha: "abcdef0",
      ciProvider: "github",
      runner: "playwright",
      reporterVersion: "1",
      shardTotal: 1,
      startedAt: finishedAt,
      lastActivityAt: finishedAt,
      finishedAt: status === "RUNNING" ? null : finishedAt,
      durationMs: status === "RUNNING" ? null : 1_000,
    },
  });
}

it("[SC-ANL-007] the minute sweep updates today's metrics after a run finishes and is quiet when nothing changed", async () => {
  const { db } = database;
  const now = new Date();
  const today = new Date(`${utcDay(now)}T00:00:00.000Z`);
  const org = await db.organization.create({ data: { name: "Fresh", slug: "metrics-fresh" } });
  const project = await db.project.create({ data: { orgId: org.id, slug: "fresh", name: "Fresh" } });
  const deleted = await db.project.create({
    data: { orgId: org.id, slug: "gone", name: "Gone", deletedAt: new Date() },
  });
  const tenant = createTenantDb(db, { orgId: org.id, projectId: project.id });
  const todayRow = async () => await tenant.projectDailyMetric.findFirst({ where: { date: today, branch: "*" } });

  await seedRun(project.id, "RUNNING", now);
  await seedRun(project.id, "PASSED", new Date(now.getTime() - 3 * DAY_MS));
  await seedRun(deleted.id, "PASSED", now);
  expect(await refreshDailyMetrics(db, now)).toBe(0);
  expect(await todayRow()).toBeNull();

  await seedRun(project.id, "PASSED", now);
  expect(await refreshDailyMetrics(db, now)).toBe(1);
  expect(await todayRow()).toMatchObject({ runCount: 1, passedRunCount: 1 });
  expect(await refreshDailyMetrics(db, now)).toBe(0);

  await seedRun(project.id, "FAILED", now);
  expect(await refreshDailyMetrics(db, now)).toBe(1);
  expect(await todayRow()).toMatchObject({ runCount: 2, passedRunCount: 1, failedRunCount: 1 });
  expect(await refreshDailyMetrics(db, now)).toBe(0);
});
