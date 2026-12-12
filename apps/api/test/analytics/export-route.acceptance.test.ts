import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api-error";
import { prepareAnalyticsExport } from "../../src/modules/analytics/analytics-export.service";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
const DAY = 86_400_000;
let app: FastifyInstance;
let viewer: TestUser;
let outsider: TestUser;
let orgId: string;
let projectId: string;
let bulkId: string;
let foreignId: string;
let risky: string;
let plain: string;

const exportPath = (query: string, id = projectId) => `/api/v1/projects/${id}/analytics/export?${query}`;

async function makeCase(db: typeof database.db, projectId: string, suiteId: string, title: string) {
  const testCase = await db.testCase.create({
    data: {
      projectId,
      suiteId,
      identifier: title,
      title,
      titlePath: [title],
      lastStatus: "PASSED",
      lastSeenAt: new Date("2026-12-01T00:00:00.000Z"),
    },
  });
  return testCase.id;
}

const caseDay = (projectId: string, testCaseId: string, date: Date, failed = 0) => ({
  projectId,
  testCaseId,
  date,
  resultCount: 4,
  passedCount: 4 - failed,
  failedCount: failed,
  flakyCount: 0,
  skippedCount: 0,
  avgDurationMs: 250,
});

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db);
  viewer = await createUser(app, db, "export-viewer@example.test");
  outsider = await createUser(app, db, "export-outsider@example.test");
  const org = await db.organization.create({ data: { name: "Export", slug: "export-primary" } });
  const other = await db.organization.create({ data: { name: "Elsewhere", slug: "export-other" } });
  orgId = org.id;
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
      { orgId: other.id, userId: outsider.id, role: "OWNER" },
    ],
  });
  const project = async (owner: string, slug: string) =>
    (await db.project.create({ data: { orgId: owner, slug, name: slug } })).id;
  projectId = await project(org.id, "export");
  bulkId = await project(org.id, "export-bulk");
  foreignId = await project(other.id, "export-foreign");

  const suite = await db.testSuite.create({ data: { projectId, name: "Suite", filePath: "s.ts" } });
  risky = await makeCase(db, projectId, suite.id, '=HYPERLINK("http://x","y")');
  plain = await makeCase(db, projectId, suite.id, "Checkout, with comma");
  const day1 = new Date("2026-12-01T00:00:00.000Z");
  const day2 = new Date("2026-12-02T00:00:00.000Z");
  await db.testCaseDailyMetric.createMany({
    data: [
      caseDay(projectId, risky, day1, 1),
      caseDay(projectId, plain, day1),
      caseDay(projectId, risky, day2),
      caseDay(projectId, plain, new Date("2026-12-20T00:00:00.000Z")),
    ],
  });
  const daily = (date: Date, branch: string, runCount: number) => ({
    projectId,
    date,
    branch,
    runCount,
    passedRunCount: runCount - 1,
    failedRunCount: 1,
    resultCount: 10,
    passedResultCount: 8,
    failedResultCount: 1,
    flakyResultCount: 0,
    skippedResultCount: 1,
    avgRunDurationMs: 1_000,
    p95RunDurationMs: 1_500,
  });
  await db.projectDailyMetric.createMany({
    data: [daily(day1, "*", 4), daily(day1, "main", 2), daily(day2, "*", 2)],
  });

  // 6 cases × 334 days = 2,004 rows: more than one page of the streamed export.
  const bulkSuite = await db.testSuite.create({ data: { projectId: bulkId, name: "Bulk", filePath: "b.ts" } });
  const bulkCases: string[] = [];
  for (let i = 0; i < 6; i += 1) bulkCases.push(await makeCase(db, bulkId, bulkSuite.id, `bulk-${i}`));
  const start = Date.parse("2026-01-01T00:00:00.000Z");
  await db.testCaseDailyMetric.createMany({
    data: bulkCases.flatMap((id) =>
      Array.from({ length: 334 }, (_, d) => caseDay(bulkId, id, new Date(start + d * DAY))),
    ),
  });
});

afterAll(async () => {
  await app?.close();
});

it("[SC-ANL-006] streams the daily view and the test case view as CSV and JSON within the cap", async () => {
  const daily = await callAs(app, viewer, "GET", exportPath("format=csv&view=daily&from=2026-12-01&to=2026-12-03"));
  expect(daily.statusCode).toBe(200);
  expect(daily.headers["content-type"]).toBe("text/csv; charset=utf-8");
  expect(daily.headers["content-disposition"]).toBe(
    'attachment; filename="analytics-daily-2026-12-01-to-2026-12-03.csv"',
  );
  expect(daily.headers["cache-control"]).toBe("private, no-store");
  expect(daily.body.split("\r\n")).toEqual([
    '"date","branch","runCount","passedRunCount","failedRunCount","runPassRate","resultCount","passedResultCount","failedResultCount","flakyResultCount","skippedResultCount","testPassRate","avgRunDurationMs","p95RunDurationMs"',
    '"2026-12-01","*","4","3","1","0.75","10","8","1","0","1","0.8889","1000","1500"',
    '"2026-12-02","*","2","1","1","0.5","10","8","1","0","1","0.8889","1000","1500"',
    "",
  ]);
  const main = await callAs(
    app,
    viewer,
    "GET",
    exportPath("format=csv&view=daily&from=2026-12-01&to=2026-12-03&branch=main"),
  );
  expect(main.body.split("\r\n").slice(1, -1)).toEqual([
    '"2026-12-01","main","2","1","1","0.5","10","8","1","0","1","0.8889","1000","1500"',
  ]);

  const cases = await callAs(
    app,
    viewer,
    "GET",
    exportPath("format=csv&view=test-cases&from=2026-12-01&to=2026-12-03"),
  );
  expect(cases.statusCode).toBe(200);
  const lines = cases.body.split("\r\n");
  expect(lines[0]).toBe(
    '"date","testCaseId","title","resultCount","passedCount","failedCount","flakyCount","skippedCount","failureRate","avgDurationMs"',
  );
  expect(lines.slice(1, -1).sort()).toEqual(
    [
      `"2026-12-01","${risky}","'=HYPERLINK(""http://x"",""y"")","4","3","1","0","0","0.25","250"`,
      `"2026-12-01","${plain}","Checkout, with comma","4","4","0","0","0","0","250"`,
      `"2026-12-02","${risky}","'=HYPERLINK(""http://x"",""y"")","4","4","0","0","0","0","250"`,
    ].sort(),
  );

  const json = await callAs(
    app,
    viewer,
    "GET",
    exportPath("format=json&view=test-cases&from=2026-12-02&to=2026-12-02"),
  );
  expect(json.headers["content-type"]).toBe("application/json; charset=utf-8");
  expect(json.headers["content-disposition"]).toBe(
    'attachment; filename="analytics-test-cases-2026-12-02-to-2026-12-02.json"',
  );
  expect(json.json()).toEqual({
    success: true,
    data: {
      view: "test-cases",
      from: "2026-12-02",
      to: "2026-12-02",
      rows: [
        {
          date: "2026-12-02",
          testCaseId: risky,
          title: '=HYPERLINK("http://x","y")',
          resultCount: 4,
          passedCount: 4,
          failedCount: 0,
          flakyCount: 0,
          skippedCount: 0,
          failureRate: 0,
          avgDurationMs: 250,
        },
      ],
    },
  });
  const empty = await callAs(app, viewer, "GET", exportPath("format=json&view=daily&from=2026-11-01&to=2026-11-02"));
  expect(empty.json()).toEqual({
    success: true,
    data: { view: "daily", from: "2026-11-01", to: "2026-11-02", rows: [] },
  });
});

it("[SC-ANL-006] pages through exports larger than one page and refuses exports above the cap", async () => {
  const bulk = await callAs(
    app,
    viewer,
    "GET",
    exportPath("format=csv&view=test-cases&from=2026-01-01&to=2026-12-31", bulkId),
  );
  expect(bulk.statusCode).toBe(200);
  const rows = bulk.body.split("\r\n").slice(1, -1);
  expect(rows).toHaveLength(2_004);
  expect(new Set(rows).size).toBe(2_004);
  expect(rows[0]).toMatch(/^"2026-01-01",/u);
  expect(rows.at(-1)).toMatch(/^"2026-11-30",/u);

  const scope = { orgId, projectId: bulkId, userId: viewer.id };
  const query = { format: "csv", view: "test-cases", from: "2026-01-01", to: "2026-12-31", branch: "*" } as const;
  const refused = prepareAnalyticsExport(database.db, scope, query, 2_000);
  await expect(refused).rejects.toBeInstanceOf(ApiError);
  await expect(refused).rejects.toMatchObject({
    statusCode: 413,
    code: "PAYLOAD_TOO_LARGE",
    message: "This export has 2,004 rows, over the 2,000 row limit. Pick a shorter date range and try again.",
  });
});

it("[SC-ANL-006] refuses bad requests and hides other tenants' projects", async () => {
  for (const query of [
    "format=xml&view=daily&from=2026-12-01&to=2026-12-02",
    "format=csv&view=runs&from=2026-12-01&to=2026-12-02",
    "format=csv&view=daily&from=2026-12-03&to=2026-12-01",
    "format=csv&view=daily&from=2025-01-01&to=2026-12-31",
    "format=csv&view=daily",
  ]) {
    const response = await callAs(app, viewer, "GET", exportPath(query));
    expect(response.statusCode, query).toBe(400);
    expect(response.json(), query).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
  }
  const query = "format=csv&view=test-cases&from=2026-12-01&to=2026-12-02";
  const foreign = await callAs(app, viewer, "GET", exportPath(query, foreignId));
  expect(foreign.statusCode).toBe(404);
  expect(foreign.body).not.toContain("testCaseId");
  expect((await callAs(app, outsider, "GET", exportPath(query))).statusCode).toBe(404);
  expect((await callAs(app, null, "GET", exportPath(query))).statusCode).toBe(401);
});
