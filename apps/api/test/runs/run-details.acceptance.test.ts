import { truncateAll, useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser } from "../orgs/helpers";

const database = useTestDatabase();
const startedAt = new Date("2026-12-05T09:00:00Z");
let app: FastifyInstance;

beforeAll(async () => {
  app = await createOrgTestApp(database.db);
});
beforeEach(async () => {
  await truncateAll(database.db);
});
afterAll(async () => {
  await app.close();
});

async function seed() {
  const db = database.db;
  const viewer = await createUser(app, db, "reader@example.test");
  const org = await db.organization.create({ data: { name: "Org", slug: "org" } });
  await db.orgMember.create({ data: { orgId: org.id, userId: viewer.id, role: "VIEWER" } });
  const [project, sibling] = await Promise.all([
    db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } }),
    db.project.create({ data: { orgId: org.id, name: "API", slug: "api" } }),
  ]);
  const createRun = (projectId: string, id: string, runNumber: number) =>
    db.testRun.create({
      data: {
        id,
        projectId,
        runNumber,
        externalRunId: `ci:${id}`,
        branch: "main",
        commitSha: "abcdef0",
        ciProvider: "local",
        runner: "playwright",
        reporterVersion: "1",
        shardTotal: 1,
        startedAt,
        lastActivityAt: startedAt,
        expectedTestCount: 3,
        totalCount: 3,
        failedCount: 2,
        passedCount: 1,
      },
    });
  const [run, another, foreign] = await Promise.all([
    createRun(project.id, "legacy-web-run", 12),
    createRun(project.id, "another-web-run", 13),
    createRun(sibling.id, "sibling-api-run", 12),
  ]);
  const createResult = async (
    runId: string,
    id: string,
    status: "FAILED" | "PASSED",
    suiteId: string,
    createdAt: Date,
  ) => {
    const testCase = await db.testCase.create({
      data: {
        projectId: project.id,
        suiteId,
        identifier: id,
        title: id,
        titlePath: ["Web", id],
        lastStatus: status,
        lastSeenAt: createdAt,
      },
    });
    return await db.testResult.create({
      data: {
        id,
        projectId: project.id,
        runId,
        testCaseId: testCase.id,
        status,
        shardIndex: 1,
        retryCount: 0,
        durationMs: 11,
        errorMessage: status === "FAILED" ? "Expected a visible element" : null,
        stackTrace: status === "FAILED" ? "at tests/web.spec.ts:4:10" : null,
        createdAt,
      },
    });
  };
  const suite = await db.testSuite.create({
    data: { projectId: project.id, filePath: "tests/web.spec.ts", name: "web" },
  });
  const [first, second, passed, unrelated] = await Promise.all([
    createResult(run.id, "failure-1", "FAILED", suite.id, new Date("2026-12-05T09:00:01Z")),
    createResult(run.id, "failure-2", "FAILED", suite.id, new Date("2026-12-05T09:00:02Z")),
    createResult(run.id, "success-3", "PASSED", suite.id, new Date("2026-12-05T09:00:03Z")),
    createResult(another.id, "unrelated-4", "FAILED", suite.id, new Date("2026-12-05T09:00:04Z")),
  ]);
  const base = `/api/v1/projects/${project.id}/runs`;
  return { viewer, run, foreign, first, second, passed, unrelated, base, results: `${base}/${run.id}/results` };
}

it("[SC-QRY-003] reads a running summary by ID and by project-local run number", async () => {
  const { viewer, run, base } = await seed();
  const byId = await callAs(app, viewer, "GET", `${base}/${run.id}`);
  const byNumber = await callAs(app, viewer, "GET", `${base}/${run.runNumber}`);
  expect([byId.statusCode, byNumber.statusCode]).toEqual([200, 200]);
  expect(byId.json<unknown>()).toMatchObject({
    data: {
      id: run.id,
      runNumber: 12,
      status: "RUNNING",
      startedAt: startedAt.toISOString(),
      shardTotal: 1,
      shardsCompleted: 0,
      counters: { total: 3, failed: 2, passed: 1 },
    },
  });
  expect(byNumber.json<unknown>()).toEqual(byId.json<unknown>());
});

it("[SC-QRY-003] pages across failure and success groups and fetches failure details on demand", async () => {
  const { viewer, results, first, second, passed } = await seed();
  const firstPage = await callAs(app, viewer, "GET", `${results}?limit=1`);
  expect(firstPage.statusCode).toBe(200);
  const page = firstPage.json<{ data: Array<{ id: string }>; meta: { cursor: string } }>();
  expect(page.data.map(({ id }) => id)).toEqual([second.id]);
  expect(page.data[0]).toMatchObject({ status: "FAILED", title: second.id, filePath: "tests/web.spec.ts" });
  expect(page.data[0]).not.toHaveProperty("stackTrace");
  expect(page.data[0]).not.toHaveProperty("errorMessage");
  const rest = await callAs(app, viewer, "GET", `${results}?limit=2&cursor=${encodeURIComponent(page.meta.cursor)}`);
  expect(rest.statusCode).toBe(200);
  const remainder = rest.json<{ data: Array<{ id: string }>; meta: { cursor: string | null } }>();
  expect(remainder.data.map(({ id }) => id)).toEqual([first.id, passed.id]);
  expect(remainder.meta.cursor).toBeNull();
  const filtered = await callAs(app, viewer, "GET", `${results}?status=PASSED`);
  expect(filtered.statusCode).toBe(200);
  expect(filtered.json<unknown>()).toMatchObject({ data: [{ id: passed.id }], meta: { cursor: null } });

  const detail = await callAs(app, viewer, "GET", `${results}/${second.id}`);
  expect(detail.statusCode).toBe(200);
  expect(detail.json<unknown>()).toMatchObject({
    data: {
      id: second.id,
      filePath: "tests/web.spec.ts",
      status: "FAILED",
      durationMs: 11,
      errorMessage: "Expected a visible element",
      stackTrace: "at tests/web.spec.ts:4:10",
    },
  });
});

it("[SC-SEC-001] hides results belonging to another run or project", async () => {
  const { viewer, results, base, foreign, unrelated } = await seed();
  expect((await callAs(app, null, "GET", results)).statusCode).toBe(401);
  for (const path of [
    `${base}/${foreign.id}`,
    `${base}/${foreign.id}/results?limit=bad`,
    `${results}/${unrelated.id}`,
    `${results}/unknown`,
  ]) {
    expect((await callAs(app, viewer, "GET", path)).statusCode).toBe(404);
  }
  for (const query of ["status=unknown", "cursor=invalid"]) {
    expect((await callAs(app, viewer, "GET", `${results}?${query}`)).statusCode).toBe(400);
  }
});

it("[SC-FLK-015] projects each case’s current flaky state without changing its run result", async () => {
  const { viewer, results, first, second, passed } = await seed();
  await database.db.testCase.update({
    where: { id: passed.testCaseId },
    data: { flakyState: "FLAKY", flakyScore: 88 },
  });
  await database.db.testCase.update({
    where: { id: first.testCaseId },
    data: { flakyState: "SUSPECTED", flakyScore: 35 },
  });
  const page = await callAs(app, viewer, "GET", results);
  expect(page.statusCode).toBe(200);
  expect(page.json<unknown>()).toMatchObject({
    data: [
      { id: second.id, status: "FAILED", flakyState: "STABLE" },
      { id: first.id, status: "FAILED", flakyState: "SUSPECTED" },
      { id: passed.id, status: "PASSED", flakyState: "FLAKY" },
    ],
  });
  const detail = await callAs(app, viewer, "GET", `${results}/${passed.id}`);
  expect(detail.statusCode).toBe(200);
  expect(detail.json<unknown>()).toMatchObject({ data: { status: "PASSED", flakyState: "FLAKY" } });
});
