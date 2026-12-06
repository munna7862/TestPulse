import { truncateAll, useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser } from "../orgs/helpers";

const database = useTestDatabase();
const day = "2026-12-02T12:00:00.000Z";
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

async function workspace() {
  const viewer = await createUser(app, database.db, "viewer@example.test");
  const own = await database.db.organization.create({ data: { name: "Own", slug: "own" } });
  const foreign = await database.db.organization.create({ data: { name: "Foreign", slug: "foreign" } });
  await database.db.orgMember.create({ data: { orgId: own.id, userId: viewer.id, role: "VIEWER" } });
  const [project, sibling, other] = await Promise.all([
    database.db.project.create({ data: { orgId: own.id, name: "Web", slug: "web" } }),
    database.db.project.create({ data: { orgId: own.id, name: "API", slug: "api" } }),
    database.db.project.create({ data: { orgId: foreign.id, name: "Private", slug: "private" } }),
  ]);
  return { viewer, project, sibling, other };
}

function run(
  projectId: string,
  runNumber: number,
  options: { branch?: string; status?: "RUNNING" | "FAILED" | "PASSED"; createdAt?: string } = {},
) {
  const createdAt = new Date(options.createdAt ?? day);
  return database.db.testRun.create({
    data: {
      projectId,
      runNumber,
      externalRunId: `ci:${runNumber}`,
      branch: options.branch ?? "main",
      status: options.status ?? "RUNNING",
      commitSha: "abcdef0",
      ciProvider: "local",
      runner: "playwright",
      reporterVersion: "1",
      shardTotal: 2,
      expectedTestCount: 12,
      totalCount: 3,
      passedCount: 2,
      failedCount: 1,
      startedAt: createdAt,
      lastActivityAt: createdAt,
      createdAt,
    },
  });
}

function route(projectId: string): string {
  return `/api/v1/projects/${projectId}/runs`;
}

it("[SC-QRY-001] combines filters and returns scoped run counters in newest-first order", async () => {
  const { viewer, project, sibling } = await workspace();
  const first = await run(project.id, 1);
  const newest = await run(project.id, 2, { createdAt: "2026-12-03T12:00:00.000Z" });
  await run(project.id, 3, { status: "FAILED" });
  await run(project.id, 4, { branch: "other" });
  await run(project.id, 5, { createdAt: "2026-11-30T12:00:00.000Z" });
  await run(sibling.id, 1);
  const query = new URLSearchParams({
    status: "RUNNING",
    branch: "main",
    from: "2026-12-01T00:00:00.000Z",
    to: "2026-12-04T00:00:00.000Z",
  });
  const response = await callAs(app, viewer, "GET", `${route(project.id)}?${query.toString()}`);
  expect(response.statusCode).toBe(200);
  const page = response.json<{
    success: boolean;
    data: Array<{ id: string }>;
    meta: { cursor: string | null; limit: number };
  }>();
  expect(page.success).toBe(true);
  expect(page.data.map(({ id }) => id)).toEqual([newest.id, first.id]);
  expect(page.data[0]).toMatchObject({
    projectId: project.id,
    runNumber: 2,
    branch: "main",
    status: "RUNNING",
    startedAt: newest.startedAt.toISOString(),
    shardTotal: 2,
    shardsCompleted: 0,
    counters: { total: 3, passed: 2, failed: 1 },
  });
  expect(page.meta).toEqual({ cursor: null, limit: 25 });
  const empty = await callAs(app, viewer, "GET", `${route(project.id)}?branch=missing`);
  expect(empty.json<unknown>()).toMatchObject({ success: true, data: [], meta: { cursor: null } });
});

it("[SC-QRY-002] uses an ID tiebreaker and keeps later pages stable after a newer insert", async () => {
  const { viewer, project } = await workspace();
  const runs = [await run(project.id, 1), await run(project.id, 2), await run(project.id, 3)];
  const expected = runs
    .map(({ id }) => id)
    .sort()
    .reverse();
  const initial = await callAs(app, viewer, "GET", `${route(project.id)}?limit=1`);
  expect(initial.statusCode).toBe(200);
  const first = initial.json<{ data: Array<{ id: string }>; meta: { cursor: string } }>();
  expect(first.data.map(({ id }) => id)).toEqual(expected.slice(0, 1));
  expect(first.meta.cursor).toBeTruthy();
  await run(project.id, 4, { createdAt: "2026-12-04T12:00:00.000Z" });
  const next = await callAs(
    app,
    viewer,
    "GET",
    `${route(project.id)}?limit=2&cursor=${encodeURIComponent(first.meta.cursor)}`,
  );
  expect(next.statusCode).toBe(200);
  const page = next.json<{ data: Array<{ id: string }>; meta: { cursor: string | null } }>();
  expect(page.data.map(({ id }) => id)).toEqual(expected.slice(1));
  expect(page.meta.cursor).toBeNull();
});

it("[SC-SEC-001] hides unknown, foreign, and deleted projects and validates parameters only for accessible projects", async () => {
  const { viewer, project, sibling, other } = await workspace();
  await database.db.project.update({ where: { id: sibling.id }, data: { deletedAt: new Date(day) } });
  expect((await callAs(app, null, "GET", route(project.id))).statusCode).toBe(401);
  for (const projectId of [sibling.id, other.id, crypto.randomUUID(), "invalid"]) {
    const response = await callAs(app, viewer, "GET", `${route(projectId)}?limit=bad`);
    expect(response.statusCode).toBe(404);
  }
  for (const query of [
    "limit=101",
    "cursor=invalid",
    "status=unknown",
    "from=2026-12-05T00:00:00Z&to=2026-12-01T00:00:00Z",
  ]) {
    const response = await callAs(app, viewer, "GET", `${route(project.id)}?${query}`);
    expect(response.statusCode).toBe(400);
  }
});
