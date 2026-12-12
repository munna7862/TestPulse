import { expect, it } from "vitest";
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
  for (const [i, finishedAt] of [now, yesterday].entries()) {
    await db.testRun.create({
      data: {
        projectId: project.id,
        runNumber: i + 1,
        externalRunId: `stale-${i}`,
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
      },
    });
  }
  const stale = await findStaleDailyMetricDays(db, now);
  expect(stale.map((row) => row.day).sort()).toEqual([utcDay(yesterday), utcDay(now)]);
  expect(stale.every((row) => row.projectId === project.id && row.orgId === org.id)).toBe(true);
  expect(await findStaleDailyMetricDays(db, now, 1)).toHaveLength(1);

  const scope = { orgId: org.id, projectId: project.id };
  for (const { day } of stale) {
    await createTenantDb(db, scope).$transaction((tx) => recomputeDailyMetrics(tx, scope, day));
  }
  expect(await findStaleDailyMetricDays(db, now)).toEqual([]);
});
