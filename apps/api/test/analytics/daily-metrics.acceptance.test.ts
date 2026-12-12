import { createTenantDb } from "@testpulse/db";
import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import {
  parseBackfillArgs,
  rebuildDailyMetrics,
  reconcileDailyMetrics,
  utcDaysBetween,
} from "../../src/queues/daily-metrics";
import { processors } from "../../src/queues/processors";

const database = useTestDatabase();
const days = ["2026-12-01", "2026-12-02", "2026-12-03"];
const at = (day: string, time: string) => new Date(`${day}T${time}.000Z`);

async function seedProject(slug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const project = await db.project.create({ data: { orgId: org.id, name: slug, slug } });
  const suite = await db.testSuite.create({ data: { projectId: project.id, name: "cart", filePath: "cart.spec.ts" } });
  const cases = await Promise.all(
    ["adds", "removes"].map((identifier) =>
      db.testCase.create({
        data: {
          projectId: project.id,
          suiteId: suite.id,
          identifier,
          title: identifier,
          titlePath: [identifier],
          lastStatus: "PASSED",
          lastSeenAt: at("2026-12-01", "00:00:00"),
        },
      }),
    ),
  );
  const runs: Array<[string, "PASSED" | "FAILED", Date, number]> = [
    ["main", "PASSED", at("2026-12-01", "09:00:00"), 1_000],
    ["main", "FAILED", at("2026-12-01", "21:00:00"), 5_000],
    ["release", "PASSED", at("2026-12-03", "00:00:00"), 2_000],
  ];
  for (const [i, [branch, status, finishedAt, durationMs]] of runs.entries()) {
    const run = await db.testRun.create({
      data: {
        projectId: project.id,
        runNumber: i + 1,
        externalRunId: `ci:${i + 1}`,
        branch,
        status,
        commitSha: "abcdef0",
        ciProvider: "github",
        runner: "playwright",
        reporterVersion: "1",
        shardTotal: 1,
        startedAt: finishedAt,
        lastActivityAt: finishedAt,
        finishedAt,
        durationMs,
      },
    });
    await db.testResult.createMany({
      data: cases.map((testCase, c) => ({
        projectId: project.id,
        runId: run.id,
        testCaseId: testCase.id,
        status: status === "FAILED" && c === 1 ? ("FAILED" as const) : ("PASSED" as const),
        retryCount: 0,
        durationMs: 200 + 100 * c,
        shardIndex: 0,
      })),
    });
  }
  return { orgId: org.id, projectId: project.id };
}

/** The stored rows without the generated id and timestamp, in a stable order. */
async function snapshot(scope: { orgId: string; projectId: string }) {
  const tenant = createTenantDb(database.db, scope);
  const project = await tenant.projectDailyMetric.findMany({ orderBy: [{ date: "asc" }, { branch: "asc" }] });
  const cases = await tenant.testCaseDailyMetric.findMany({ orderBy: [{ date: "asc" }, { testCaseId: "asc" }] });
  return {
    project: project.map(({ id: _id, computedAt: _at, ...row }) => row),
    cases: cases.map(({ id: _id, computedAt: _at, ...row }) => row),
  };
}

it("[SC-ANL-002] backfills the same rows twice and nightly reconciliation replaces drifted rows", async () => {
  const first = await seedProject("metrics-first");
  const second = await seedProject("metrics-second");

  expect(await rebuildDailyMetrics(database.db, days)).toEqual({ projects: 2, projectDays: 6 });
  const backfilled = await snapshot(first);
  expect(backfilled.project.map((row) => [row.date.toISOString().slice(0, 10), row.branch, row.runCount])).toEqual([
    ["2026-12-01", "*", 2],
    ["2026-12-01", "main", 2],
    ["2026-12-02", "*", 0],
    ["2026-12-03", "*", 1],
    ["2026-12-03", "release", 1],
  ]);
  expect(backfilled.cases).toHaveLength(4);

  // A second backfill for one project gives the same rows and leaves the other project alone.
  const otherBefore = await snapshot(second);
  expect(await rebuildDailyMetrics(database.db, days, first)).toEqual({ projects: 1, projectDays: 3 });
  expect(await snapshot(first)).toEqual(backfilled);
  expect(await snapshot(second)).toEqual(otherBefore);

  // Corrupt the Dec 1 rows the way a missed or doubled incremental update would.
  const tenant = createTenantDb(database.db, first);
  const dec1 = at("2026-12-01", "00:00:00");
  await tenant.projectDailyMetric.updateMany({ where: { date: dec1, branch: "*" }, data: { runCount: 99 } });
  await tenant.testCaseDailyMetric.deleteMany({ where: { date: dec1 } });
  await tenant.projectDailyMetric.create({
    data: {
      projectId: first.projectId,
      date: dec1,
      branch: "ghost",
      runCount: 1,
      passedRunCount: 1,
      failedRunCount: 0,
      resultCount: 0,
      passedResultCount: 0,
      failedResultCount: 0,
      flakyResultCount: 0,
      skippedResultCount: 0,
    },
  });
  expect(await snapshot(first)).not.toEqual(backfilled);

  // The 00:15 UTC job on Dec 2 recomputes Dec 1 for every live project through the processor.
  await processors["system.daily-metrics-reconcile"]({}, {
    db: database.db,
    now: () => at("2026-12-02", "00:15:00"),
  } as unknown as Parameters<(typeof processors)["system.daily-metrics-reconcile"]>[1]);
  expect(await snapshot(first)).toEqual(backfilled);
  expect(await snapshot(second)).toEqual(otherBefore);

  // A soft-deleted project is skipped by the nightly pass.
  await database.db.project.updateMany({ where: { id: second.projectId }, data: { deletedAt: new Date() } });
  expect(await reconcileDailyMetrics(database.db, at("2026-12-02", "00:15:00"))).toEqual({
    projects: 1,
    projectDays: 1,
  });
});

it("[SC-ANL-002] reads backfill arguments as an inclusive range of UTC days with limits", () => {
  expect(utcDaysBetween("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  expect(parseBackfillArgs(["--from", "2026-12-01", "--to", "2026-12-01"])).toEqual({ days: ["2026-12-01"] });
  expect(parseBackfillArgs(["--from", "2026-12-01", "--to", "2026-12-02", "--org", "o1", "--project", "p1"])).toEqual({
    days: ["2026-12-01", "2026-12-02"],
    target: { orgId: "o1", projectId: "p1" },
  });
  for (const argv of [
    [],
    ["--from", "2026-12-01"],
    ["--from", "2026-12-02", "--to", "2026-12-01"],
    ["--from", "2026-02-30", "--to", "2026-03-01"],
    ["--from", "2025-01-01", "--to", "2026-12-31"],
    ["--from", "2026-12-01", "--to", "2026-12-02", "--org", "o1"],
    ["--from", "2026-12-01", "--to", "2026-12-02", "--since", "x"],
  ]) {
    expect(() => parseBackfillArgs(argv), argv.join(" ")).toThrow(RangeError);
  }
});
