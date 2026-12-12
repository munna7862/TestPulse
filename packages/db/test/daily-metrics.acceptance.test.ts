import { expect, it } from "vitest";
import { recomputeDailyMetrics, utcDay } from "../src/daily-metrics";
import type { ResultStatus, RunStatus } from "../src/generated/prisma/enums";
import { createTenantDb } from "../src/tenant-client";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();

type SeedRun = {
  branch: string;
  status: RunStatus;
  finishedAt: string | null;
  durationMs: number | null;
  results: ResultStatus[];
};

// Two finished days, a day with nothing, a running run and a run that crosses midnight.
const seed: SeedRun[] = [
  {
    branch: "main",
    status: "PASSED",
    finishedAt: "2026-12-01T00:00:00.000Z",
    durationMs: 1_000,
    results: ["PASSED", "PASSED", "SKIPPED"],
  },
  {
    branch: "main",
    status: "FAILED",
    finishedAt: "2026-12-01T12:30:00.000Z",
    durationMs: 4_000,
    results: ["PASSED", "FAILED", "FLAKY"],
  },
  {
    branch: "feature/x",
    status: "TIMED_OUT",
    finishedAt: "2026-12-01T18:00:00.000Z",
    durationMs: 9_000,
    results: ["FAILED"],
  },
  { branch: "feature/x", status: "CANCELLED", finishedAt: "2026-12-01T19:00:00.000Z", durationMs: null, results: [] },
  {
    branch: "main",
    status: "PASSED",
    finishedAt: "2026-12-01T23:59:59.999Z",
    durationMs: 2_000,
    results: ["PASSED", "PASSED", "PASSED"],
  },
  { branch: "main", status: "RUNNING", finishedAt: null, durationMs: null, results: ["FAILED", "FAILED"] },
  {
    branch: "main",
    status: "PASSED",
    finishedAt: "2026-12-02T00:10:00.000Z",
    durationMs: 3_000,
    results: ["PASSED", "FLAKY", "PASSED"],
  },
];

function percentile95(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(0.95 * sorted.length) - 1] ?? null;
}

/** The same metrics worked out in TypeScript from the seed, to compare with what SQL stored. */
function expectedProjectRows(day: string): Array<Record<string, unknown>> {
  const finished = seed.filter((r) => r.status !== "RUNNING" && r.finishedAt?.startsWith(day));
  const groups = new Map<string, SeedRun[]>([["*", finished]]);
  for (const run of finished) groups.set(run.branch, [...(groups.get(run.branch) ?? []), run]);
  return [...groups].map(([branch, runs]) => {
    const results = runs.flatMap((r) => r.results);
    const durations = runs.flatMap((r) => (r.durationMs === null ? [] : [r.durationMs]));
    const count = (s: ResultStatus) => results.filter((r) => r === s).length;
    return {
      branch,
      runCount: runs.length,
      passedRunCount: runs.filter((r) => r.status === "PASSED").length,
      failedRunCount: runs.filter((r) => r.status === "FAILED" || r.status === "TIMED_OUT").length,
      resultCount: results.length,
      passedResultCount: count("PASSED"),
      failedResultCount: count("FAILED"),
      flakyResultCount: count("FLAKY"),
      skippedResultCount: count("SKIPPED"),
      avgRunDurationMs:
        durations.length === 0 ? null : Math.round(durations.reduce((a, b) => a + b, 0) / durations.length),
      p95RunDurationMs: percentile95(durations),
    };
  });
}

it("[SC-ANL-001] aggregates seeded runs, including an empty day, into metrics that match the raw data", async () => {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Metrics", slug: "daily-metrics" } });
  const foreign = await db.organization.create({ data: { name: "Other", slug: "daily-metrics-other" } });
  const project = await db.project.create({ data: { orgId: org.id, slug: "metrics", name: "Metrics" } });
  const suite = await db.testSuite.create({ data: { projectId: project.id, name: "Suite", filePath: "s.ts" } });
  const cases = await Promise.all(
    [0, 1, 2].map((i) =>
      db.testCase.create({
        data: {
          projectId: project.id,
          suiteId: suite.id,
          identifier: `case-${i}`,
          title: `Case ${i}`,
          titlePath: [`Case ${i}`],
          lastStatus: "PASSED",
          lastSeenAt: new Date("2026-12-01T00:00:00.000Z"),
        },
      }),
    ),
  );
  for (const [i, run] of seed.entries()) {
    const at = new Date(run.finishedAt ?? "2026-12-01T10:00:00.000Z");
    const created = await db.testRun.create({
      data: {
        projectId: project.id,
        runNumber: i + 1,
        externalRunId: `run-${i + 1}`,
        branch: run.branch,
        status: run.status,
        commitSha: "abcdef0",
        ciProvider: "local",
        runner: "playwright",
        reporterVersion: "1",
        shardTotal: 1,
        startedAt: at,
        lastActivityAt: at,
        finishedAt: run.finishedAt === null ? null : at,
        durationMs: run.durationMs,
      },
    });
    await db.testResult.createMany({
      data: run.results.map((status, c) => ({
        projectId: project.id,
        runId: created.id,
        testCaseId: cases[c]?.id ?? "",
        status,
        retryCount: status === "FLAKY" ? 1 : 0,
        durationMs: 100 * (c + 1) + 10 * i,
        shardIndex: 0,
      })),
    });
  }

  const scope = { orgId: org.id, projectId: project.id };
  const tenant = createTenantDb(db, scope);
  const days = ["2026-12-01", "2026-12-02", "2026-12-03"];
  for (const day of days) {
    await tenant.$transaction((tx) => recomputeDailyMetrics(tx, scope, day));
  }

  for (const day of days) {
    const stored = await tenant.projectDailyMetric.findMany({ where: { date: new Date(`${day}T00:00:00.000Z`) } });
    expect(
      stored.map(({ id: _id, projectId: _p, date: _d, computedAt: _c, ...metrics }) => metrics),
      day,
    ).toEqual(expect.arrayContaining(expectedProjectRows(day)));
    expect(stored, day).toHaveLength(expectedProjectRows(day).length);
  }
  const empty = await tenant.projectDailyMetric.findMany({ where: { date: new Date("2026-12-03T00:00:00.000Z") } });
  expect(empty).toMatchObject([
    { branch: "*", runCount: 0, resultCount: 0, avgRunDurationMs: null, p95RunDurationMs: null },
  ]);

  // Test case rows: the finished runs of Dec 1 only (the running run and the Dec 2 run are not counted).
  const dec1 = seed.flatMap((r, i) =>
    r.status !== "RUNNING" && r.finishedAt?.startsWith("2026-12-01") ? [{ r, i }] : [],
  );
  const caseRows = await tenant.testCaseDailyMetric.findMany({ where: { date: new Date("2026-12-01T00:00:00.000Z") } });
  for (const [c, testCase] of cases.entries()) {
    const raw = dec1.flatMap(({ r, i }) => {
      const status = r.results[c];
      return status ? [{ status, durationMs: 100 * (c + 1) + 10 * i }] : [];
    });
    const count = (s: ResultStatus) => raw.filter((x) => x.status === s).length;
    expect(caseRows.find((row) => row.testCaseId === testCase.id)).toMatchObject({
      resultCount: raw.length,
      passedCount: count("PASSED"),
      failedCount: count("FAILED"),
      flakyCount: count("FLAKY"),
      skippedCount: count("SKIPPED"),
      avgDurationMs: Math.round(raw.reduce((a, x) => a + x.durationMs, 0) / raw.length),
    });
  }
  expect(caseRows).toHaveLength(3);
  expect(await tenant.testCaseDailyMetric.count({ where: { date: new Date("2026-12-03T00:00:00.000Z") } })).toBe(0);

  // Another organization naming this project gets nothing back and changes nothing.
  const leak = { orgId: foreign.id, projectId: project.id };
  expect(
    await createTenantDb(db, leak).$transaction((tx) => recomputeDailyMetrics(tx, leak, "2026-12-01")),
  ).toBeUndefined();
  expect(await tenant.projectDailyMetric.count()).toBe(
    days.reduce((total, day) => total + expectedProjectRows(day).length, 0),
  );
});

it("[SC-ANL-001] uses UTC days and refuses anything that is not a calendar day", async () => {
  expect(utcDay(new Date("2026-12-01T23:59:59.999Z"))).toBe("2026-12-01");
  expect(utcDay(new Date("2026-12-02T05:00:00.000+05:30"))).toBe("2026-12-01");
  const scope = { orgId: "org", projectId: "project" };
  for (const day of ["2026-13-01", "2026-12-1", "yesterday", "2026-12-01T00:00:00Z"]) {
    await expect(
      createTenantDb(database.db, scope).$transaction((tx) => recomputeDailyMetrics(tx, scope, day)),
    ).rejects.toThrow(RangeError);
  }
});
