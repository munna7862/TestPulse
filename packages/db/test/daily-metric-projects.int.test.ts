import { expect, it } from "vitest";
import { createPrismaClient } from "../src/client";
import { findDailyMetricProjects, findStaleDailyMetricDays, recomputeDailyMetrics, utcDay } from "../src/daily-metrics";
import { createTenantDb } from "../src/tenant-client";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();

it("lists live projects in live organizations by id, a page at a time", async () => {
  const { db } = database;
  const live = await db.organization.create({ data: { name: "Live", slug: "metric-projects-live" } });
  const gone = await db.organization.create({
    data: { name: "Gone", slug: "metric-projects-gone", deletedAt: new Date() },
  });
  const projects = await Promise.all(
    ["a", "b", "c"].map((slug) => db.project.create({ data: { orgId: live.id, slug, name: slug } })),
  );
  await db.project.create({ data: { orgId: live.id, slug: "deleted", name: "deleted", deletedAt: new Date() } });
  await db.project.create({ data: { orgId: gone.id, slug: "orphan", name: "orphan" } });

  const expected = projects.map(({ id, orgId }) => ({ id, orgId })).sort((x, y) => x.id.localeCompare(y.id));
  const firstPage = await findDailyMetricProjects(db, undefined, 2);
  expect(firstPage).toEqual(expected.slice(0, 2));
  expect(await findDailyMetricProjects(db, firstPage.at(-1)?.id, 2)).toEqual(expected.slice(2));
  expect(await findDailyMetricProjects(db)).toEqual(expected);
});

it("finds project days whose metrics are older than a finished run, and none once they are rebuilt", async () => {
  const { db } = database;
  const now = new Date();
  const org = await db.organization.create({ data: { name: "Stale", slug: "metric-days-stale" } });
  const project = await db.project.create({ data: { orgId: org.id, slug: "stale", name: "Stale" } });
  const yesterday = new Date(now.getTime() - 86_400_000);
  const finishRun = async (runNumber: number, finishedAt: Date, updatedAt?: Date) =>
    await db.testRun.create({
      data: {
        projectId: project.id,
        runNumber,
        externalRunId: `stale-${runNumber}`,
        branch: "main",
        status: "PASSED",
        commitSha: "abcdef0",
        ciProvider: "local",
        runner: "playwright",
        reporterVersion: "1",
        shardTotal: 1,
        startedAt: finishedAt,
        lastActivityAt: finishedAt,
        finishedAt,
        durationMs: 10,
        updatedAt,
      },
    });
  await finishRun(1, now);
  await finishRun(2, yesterday);
  const stale = await findStaleDailyMetricDays(db, now);
  expect(stale.map((row) => row.day).sort()).toEqual([utcDay(yesterday), utcDay(now)]);
  expect(stale.every((row) => row.projectId === project.id && row.orgId === org.id)).toBe(true);
  expect(await findStaleDailyMetricDays(db, now, 1)).toHaveLength(1);

  const scope = { orgId: org.id, projectId: project.id };
  for (const { day } of stale) {
    await createTenantDb(db, scope).$transaction((tx) => recomputeDailyMetrics(tx, scope, day));
  }
  expect(await findStaleDailyMetricDays(db, now)).toEqual([]);

  // A run that commits after the rebuild carries an `updatedAt` from before it; either day is found by its run count.
  await finishRun(3, now, yesterday);
  await finishRun(4, yesterday, yesterday);
  const late = await findStaleDailyMetricDays(db, now);
  expect(late.map((row) => row.day).sort()).toEqual([utcDay(yesterday), utcDay(now)]);
});

it.each([
  ["ahead of UTC", "Asia/Kolkata"],
  ["behind UTC", "America/New_York"],
])(
  "[SC-ANL-007] finds a run that finished after the last rebuild when the database session is %s",
  async (_label, timeZone) => {
    const url = new URL(database.url);
    url.searchParams.set("options", `-c TimeZone=${timeZone}`);
    const db = createPrismaClient(url.toString());
    try {
      expect(await db.$queryRaw`SELECT current_setting('TimeZone') AS "timeZone"`).toEqual([{ timeZone }]);
      const now = new Date();
      const slug = `zone-${timeZone.toLowerCase().replace(/[^a-z]/g, "-")}`;
      const org = await db.organization.create({ data: { name: "Zone", slug } });
      const project = await db.project.create({ data: { orgId: org.id, slug: "zone", name: "Zone" } });
      const scope = { orgId: org.id, projectId: project.id };
      const finishRun = async (runNumber: number) =>
        await db.testRun.create({
          data: {
            projectId: project.id,
            runNumber,
            externalRunId: `zone-${runNumber}`,
            branch: "main",
            status: "PASSED",
            commitSha: "abcdef0",
            ciProvider: "local",
            runner: "playwright",
            reporterVersion: "1",
            shardTotal: 1,
            startedAt: now,
            lastActivityAt: now,
            finishedAt: now,
            durationMs: 10,
          },
        });
      const isStale = async () =>
        (await findStaleDailyMetricDays(db, now)).some(({ projectId }) => projectId === project.id);

      const rebuild = async () =>
        await createTenantDb(db, scope).$transaction((tx) => recomputeDailyMetrics(tx, scope, utcDay(now)));

      const run = await finishRun(1);
      const suite = await db.testSuite.create({
        data: { projectId: project.id, name: "Zone", filePath: "zone.spec.ts" },
      });
      const testCase = await db.testCase.create({
        data: {
          projectId: project.id,
          suiteId: suite.id,
          identifier: "zone",
          title: "zone",
          titlePath: ["zone"],
          lastStatus: "PASSED",
          lastSeenAt: now,
        },
      });
      await db.testResult.create({
        data: {
          projectId: project.id,
          runId: run.id,
          testCaseId: testCase.id,
          status: "PASSED",
          retryCount: 0,
          durationMs: 10,
          shardIndex: 1,
        },
      });
      await rebuild();
      expect(await isStale()).toBe(false);
      const caseRow = await db.testCaseDailyMetric.findFirstOrThrow({ where: { projectId: project.id } });
      // Both zones are hours from UTC, so a minute of slack cannot hide a local timestamp.
      expect(Math.abs(caseRow.computedAt.getTime() - Date.now())).toBeLessThan(60_000);

      await finishRun(2);
      expect(await isStale()).toBe(true);
      await rebuild();
      expect(await isStale()).toBe(false);
    } finally {
      await db.$disconnect();
    }
  },
);
