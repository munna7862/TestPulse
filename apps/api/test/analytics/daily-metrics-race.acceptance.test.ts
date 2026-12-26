import { createTenantDb, utcDay } from "@testpulse/db";
import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { refreshDailyMetrics } from "../../src/queues/daily-metrics";

const database = useTestDatabase();

async function seedProject(slug: string, now: Date) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const project = await db.project.create({ data: { orgId: org.id, slug, name: slug } });
  const tenant = createTenantDb(db, { orgId: org.id, projectId: project.id });
  const seedRun = async (runNumber: number, status: "PASSED" | "RUNNING") =>
    await db.testRun.create({
      data: {
        projectId: project.id,
        runNumber,
        externalRunId: `ci:${runNumber}`,
        branch: "main",
        status,
        commitSha: "abcdef0",
        ciProvider: "github",
        runner: "playwright",
        reporterVersion: "1",
        shardTotal: 1,
        startedAt: now,
        lastActivityAt: now,
        finishedAt: status === "RUNNING" ? null : now,
        durationMs: status === "RUNNING" ? null : 1_000,
      },
    });
  const todayRow = async () =>
    await tenant.projectDailyMetric.findFirst({
      where: { date: new Date(`${utcDay(now)}T00:00:00.000Z`), branch: "*" },
    });
  return { seedRun, todayRow };
}

it("[SC-ANL-009] a run whose final update commits after a refresh read its day is counted by the next refresh", async () => {
  const { db } = database;
  const now = new Date();
  const { seedRun, todayRow } = await seedProject("metrics-race", now);
  await seedRun(1, "PASSED");
  const racing = await seedRun(2, "RUNNING");

  await db.$transaction(async (tx) => {
    await tx.testRun.updateMany({
      where: { id: racing.id },
      // The app sets `updatedAt` before the commit; a second of lag keeps it clearly older than the refresh.
      data: { status: "TIMED_OUT", finishedAt: now, durationMs: 1_000, updatedAt: new Date(now.getTime() - 1_000) },
    });
    expect(await refreshDailyMetrics(db, now)).toBe(1);
    expect(await todayRow()).toMatchObject({ runCount: 1, failedRunCount: 0 });
  });

  expect(await refreshDailyMetrics(db, now)).toBe(1);
  expect(await todayRow()).toMatchObject({ runCount: 2, passedRunCount: 1, failedRunCount: 1 });
  expect(await refreshDailyMetrics(db, now)).toBe(0);
});

it("[SC-ANL-009] a day that counted more runs than are still stored is not rebuilt", async () => {
  const { db } = database;
  const now = new Date();
  const { seedRun, todayRow } = await seedProject("metrics-deleted-run", now);
  await seedRun(1, "PASSED");
  const removed = await seedRun(2, "PASSED");
  expect(await refreshDailyMetrics(db, now)).toBe(1);

  await db.testRun.delete({ where: { id: removed.id } });
  expect(await refreshDailyMetrics(db, now)).toBe(0);
  expect(await todayRow()).toMatchObject({ runCount: 2 });
});
