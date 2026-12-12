import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
const DAY = 86_400_000;
const opened = new Date("2026-12-01T00:00:00.000Z");
let app: FastifyInstance;
let viewer: TestUser;
let outsider: TestUser;
let projectId: string;
let foreignId: string;

const daily = (projectId: string, date: string, branch: string, overrides: Record<string, number | null>) => ({
  projectId,
  date: new Date(`${date}T00:00:00.000Z`),
  branch,
  runCount: 0,
  passedRunCount: 0,
  failedRunCount: 0,
  resultCount: 0,
  passedResultCount: 0,
  failedResultCount: 0,
  flakyResultCount: 0,
  skippedResultCount: 0,
  avgRunDurationMs: null,
  p95RunDurationMs: null,
  ...overrides,
});

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db);
  viewer = await createUser(app, db, "mttr-viewer@example.test");
  outsider = await createUser(app, db, "mttr-outsider@example.test");
  const org = await db.organization.create({ data: { name: "Mttr", slug: "mttr-primary" } });
  const other = await db.organization.create({ data: { name: "Elsewhere", slug: "mttr-other" } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
      { orgId: other.id, userId: outsider.id, role: "OWNER" },
    ],
  });
  projectId = (await db.project.create({ data: { orgId: org.id, slug: "mttr", name: "Mttr" } })).id;
  foreignId = (await db.project.create({ data: { orgId: other.id, slug: "mttr-foreign", name: "Foreign" } })).id;

  const suite = await db.testSuite.create({ data: { projectId, name: "Suite", filePath: "s.ts" } });
  // Closed after 1, 3 and 7 days (resolved), 8 days (dismissed), 40 days (resolved, outside the window); one open.
  const records = [
    ["RESOLVED", 1],
    ["RESOLVED", 3],
    ["RESOLVED", 7],
    ["DISMISSED", 8],
    ["RESOLVED", 40],
    ["ACTIVE", null],
  ] as const;
  for (const [i, [status, days]] of records.entries()) {
    const test = await db.testCase.create({
      data: {
        projectId,
        suiteId: suite.id,
        identifier: `mttr-${i}`,
        title: `Case ${i}`,
        titlePath: [`Case ${i}`],
        lastStatus: "FAILED",
        lastSeenAt: opened,
      },
    });
    await db.quarantineRecord.create({
      data: {
        projectId,
        testCaseId: test.id,
        createdById: viewer.id,
        reason: "mttr",
        status,
        createdAt: opened,
        slaDueAt: new Date(opened.getTime() + 14 * DAY),
        closedAt: days === null ? null : new Date(opened.getTime() + days * DAY),
      },
    });
  }

  await db.projectDailyMetric.createMany({
    data: [
      // main: 3 runs at 1,000 ms then 1 run at 5,000 ms → run-weighted average 2,000 ms.
      daily(projectId, "2026-12-01", "main", {
        runCount: 3,
        passedRunCount: 3,
        resultCount: 30,
        passedResultCount: 30,
        avgRunDurationMs: 1_000,
      }),
      daily(projectId, "2026-12-02", "main", {
        runCount: 1,
        failedRunCount: 1,
        resultCount: 10,
        passedResultCount: 6,
        failedResultCount: 2,
        flakyResultCount: 1,
        skippedResultCount: 1,
        avgRunDurationMs: 5_000,
      }),
      // feature: 2 runs, 1 passed, 2,500 ms.
      daily(projectId, "2026-12-02", "feature/x", {
        runCount: 2,
        passedRunCount: 1,
        failedRunCount: 1,
        resultCount: 20,
        passedResultCount: 15,
        failedResultCount: 5,
        avgRunDurationMs: 2_500,
      }),
      // Outside the window, the all-branches total and another tenant never count.
      daily(projectId, "2026-12-20", "main", { runCount: 9, passedRunCount: 9, avgRunDurationMs: 9_000 }),
      daily(projectId, "2026-12-02", "*", { runCount: 99, passedRunCount: 99 }),
      daily(foreignId, "2026-12-02", "main", { runCount: 7, passedRunCount: 7 }),
    ],
  });
});

afterAll(async () => {
  await app?.close();
});

const mttr = (query: string, id = projectId) => `/api/v1/projects/${id}/analytics/mttr?${query}`;
const branches = (query: string, id = projectId) => `/api/v1/projects/${id}/analytics/branches?${query}`;

it("[SC-ANL-005] computes MTTR and median from resolved quarantines by ISO week, with dismissals apart", async () => {
  const response = await callAs(app, viewer, "GET", mttr("from=2026-12-01&to=2026-12-14"));
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    success: true,
    data: {
      from: "2026-12-01",
      to: "2026-12-14",
      resolvedCount: 3,
      meanResolutionMs: (11 * DAY) / 3,
      medianResolutionMs: 3 * DAY,
      dismissedCount: 1,
      weeks: [
        {
          weekStart: "2026-11-30",
          resolvedCount: 2,
          meanResolutionMs: 2 * DAY,
          medianResolutionMs: 2 * DAY,
          dismissedCount: 0,
        },
        {
          weekStart: "2026-12-07",
          resolvedCount: 1,
          meanResolutionMs: 7 * DAY,
          medianResolutionMs: 7 * DAY,
          dismissedCount: 1,
        },
        {
          weekStart: "2026-12-14",
          resolvedCount: 0,
          meanResolutionMs: null,
          medianResolutionMs: null,
          dismissedCount: 0,
        },
      ],
    },
  });

  const later = await callAs(app, viewer, "GET", mttr("from=2027-01-10&to=2027-01-10"));
  expect(later.json()).toMatchObject({
    data: { resolvedCount: 1, meanResolutionMs: 40 * DAY, weeks: [{ weekStart: "2027-01-04" }] },
  });
});

it("[SC-ANL-005] compares two branches over the same window and reports compare minus base", async () => {
  const response = await callAs(
    app,
    viewer,
    "GET",
    branches("from=2026-12-01&to=2026-12-10&base=main&compare=feature/x"),
  );
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    success: true,
    data: {
      from: "2026-12-01",
      to: "2026-12-10",
      base: {
        branch: "main",
        daysWithRuns: 2,
        runCount: 4,
        passedRunCount: 3,
        failedRunCount: 1,
        runPassRate: 0.75,
        resultCount: 40,
        failedResultCount: 2,
        flakyResultCount: 1,
        testPassRate: 0.9231,
        avgRunDurationMs: 2_000,
      },
      compare: {
        branch: "feature/x",
        daysWithRuns: 1,
        runCount: 2,
        passedRunCount: 1,
        failedRunCount: 1,
        runPassRate: 0.5,
        resultCount: 20,
        failedResultCount: 5,
        flakyResultCount: 0,
        testPassRate: 0.75,
        avgRunDurationMs: 2_500,
      },
      difference: { runPassRate: -0.25, testPassRate: -0.1731, avgRunDurationMs: 500 },
    },
  });

  const unknown = await callAs(app, viewer, "GET", branches("from=2026-12-01&to=2026-12-10&base=main&compare=gone"));
  expect(unknown.json()).toMatchObject({
    data: {
      compare: { branch: "gone", runCount: 0, runPassRate: null, avgRunDurationMs: null },
      difference: { runPassRate: null, testPassRate: null, avgRunDurationMs: null },
    },
  });
});

it("[SC-ANL-005] refuses bad windows and branch pairs, and hides other tenants' projects", async () => {
  for (const url of [
    mttr("from=2026-12-03&to=2026-12-01"),
    mttr("from=2025-01-01&to=2026-12-31"),
    branches("from=2026-12-01&to=2026-12-02&base=main&compare=main"),
    branches("from=2026-12-01&to=2026-12-02&base=*&compare=main"),
    branches("from=2026-12-01&to=2026-12-02&base=main"),
  ]) {
    const response = await callAs(app, viewer, "GET", url);
    expect(response.statusCode, url).toBe(400);
    expect(response.json(), url).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
  }
  for (const url of [
    mttr("from=2026-12-01&to=2026-12-14", foreignId),
    branches("from=2026-12-01&to=2026-12-10&base=main&compare=feature/x", foreignId),
  ]) {
    expect((await callAs(app, viewer, "GET", url)).statusCode).toBe(404);
  }
  expect((await callAs(app, outsider, "GET", mttr("from=2026-12-01&to=2026-12-14"))).statusCode).toBe(404);
  expect((await callAs(app, null, "GET", branches("from=2026-12-01&to=2026-12-10&base=a&compare=b"))).statusCode).toBe(
    401,
  );
});
