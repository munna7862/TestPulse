import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
let viewer: TestUser;
let outsider: TestUser;
let projectId: string;
let hiddenId: string;
let foreignId: string;
const path = (query: string, id = projectId) => `/api/v1/projects/${id}/analytics/daily?${query}`;

const metric = (projectId: string, date: string, branch: string, overrides: Record<string, number | null> = {}) => ({
  projectId,
  date: new Date(`${date}T00:00:00.000Z`),
  branch,
  runCount: 4,
  passedRunCount: 3,
  failedRunCount: 1,
  resultCount: 40,
  passedResultCount: 30,
  failedResultCount: 4,
  flakyResultCount: 2,
  skippedResultCount: 4,
  avgRunDurationMs: 2_500,
  p95RunDurationMs: 4_000,
  ...overrides,
});

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db);
  viewer = await createUser(app, db, "analytics-viewer@example.test");
  outsider = await createUser(app, db, "analytics-outsider@example.test");
  const org = await db.organization.create({ data: { name: "Analytics", slug: "analytics-primary" } });
  const other = await db.organization.create({ data: { name: "Elsewhere", slug: "analytics-other" } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
      { orgId: other.id, userId: outsider.id, role: "OWNER" },
    ],
  });
  const project = async (orgId: string, slug: string) =>
    (await db.project.create({ data: { orgId, slug, name: slug } })).id;
  projectId = await project(org.id, "analytics");
  hiddenId = await project(org.id, "analytics-hidden");
  foreignId = await project(other.id, "analytics-foreign");
  await db.projectDailyMetric.createMany({
    data: [
      metric(projectId, "2026-12-01", "*"),
      metric(projectId, "2026-12-01", "main", { runCount: 2, passedRunCount: 2, failedRunCount: 0 }),
      metric(projectId, "2026-12-03", "*", {
        runCount: 1,
        passedRunCount: 0,
        failedRunCount: 0,
        resultCount: 2,
        passedResultCount: 0,
        failedResultCount: 0,
        flakyResultCount: 0,
        skippedResultCount: 2,
        avgRunDurationMs: null,
        p95RunDurationMs: null,
      }),
      metric(hiddenId, "2026-12-01", "*"),
      metric(foreignId, "2026-12-01", "*"),
    ],
  });
  await db.project.updateMany({ where: { id: hiddenId }, data: { deletedAt: new Date() } });
});

afterAll(async () => {
  await app?.close();
});

it("[SC-ANL-008] returns one point per UTC day with rates, zeros for days without rows, and a branch filter", async () => {
  const response = await callAs(app, viewer, "GET", path("from=2026-12-01&to=2026-12-03"));
  expect(response.statusCode).toBe(200);
  const { data } = response.json<{ data: { branch: string; days: Array<Record<string, unknown>> } }>();
  expect(data.branch).toBe("*");
  expect(data.days.map((day) => day.date)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
  expect(data.days[0]).toEqual({
    date: "2026-12-01",
    runCount: 4,
    passedRunCount: 3,
    failedRunCount: 1,
    runPassRate: 0.75,
    resultCount: 40,
    passedResultCount: 30,
    failedResultCount: 4,
    flakyResultCount: 2,
    skippedResultCount: 4,
    testPassRate: 0.8333,
    avgRunDurationMs: 2_500,
    p95RunDurationMs: 4_000,
  });
  expect(data.days[1]).toMatchObject({ runCount: 0, resultCount: 0, runPassRate: null, testPassRate: null });
  // Every result was skipped: nothing ran, so there is no test pass rate.
  expect(data.days[2]).toMatchObject({ runCount: 1, runPassRate: 0, testPassRate: null, avgRunDurationMs: null });

  const main = await callAs(app, viewer, "GET", path("from=2026-12-01&to=2026-12-02&branch=main"));
  expect(main.json()).toMatchObject({
    data: {
      branch: "main",
      days: [
        { runCount: 2, runPassRate: 1 },
        { runCount: 0, runPassRate: null },
      ],
    },
  });
});

it("[SC-ANL-008] refuses reversed, oversized and malformed ranges", async () => {
  for (const query of [
    "from=2026-12-03&to=2026-12-01",
    "from=2025-01-01&to=2026-12-31",
    "from=2026-12-01",
    "from=2026-12-01&to=yesterday",
    "from=2026-12-01&to=2026-12-02&branch=",
  ]) {
    const response = await callAs(app, viewer, "GET", path(query));
    expect(response.statusCode, query).toBe(400);
    expect(response.json(), query).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
  }
});

it("[SC-ANL-008] hides deleted, foreign and unknown projects behind the same not-found answer", async () => {
  const query = "from=2026-12-01&to=2026-12-01";
  for (const id of [hiddenId, foreignId, "01950000-0000-7000-8000-00000000dead"]) {
    const response = await callAs(app, viewer, "GET", path(query, id));
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain("runCount");
  }
  expect((await callAs(app, outsider, "GET", path(query))).statusCode).toBe(404);
  expect((await callAs(app, null, "GET", path(query))).statusCode).toBe(401);
});
