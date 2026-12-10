import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
const lastSeenAt = new Date("2026-12-10T15:00:00Z");
const ids = [
  "01950000-0000-7000-8000-000000000111",
  "01950000-0000-7000-8000-000000000112",
  "01950000-0000-7000-8000-000000000113",
  "01950000-0000-7000-8000-000000000114",
  "01950000-0000-7000-8000-000000000115",
] as const;
let app: FastifyInstance;
let viewer: TestUser;
let outsider: TestUser;
let route: string;
let siblingRoute: string;
let foreignRoute: string;

beforeAll(async () => {
  const db = database.db;
  app = await createOrgTestApp(db);
  viewer = await createUser(app, db, "flaky-rank-viewer@example.test");
  outsider = await createUser(app, db, "flaky-rank-outsider@example.test");
  const org = await db.organization.create({ data: { name: "Rank", slug: "rank" } });
  const foreignOrg = await db.organization.create({ data: { name: "Foreign", slug: "foreign" } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
      { orgId: foreignOrg.id, userId: outsider.id, role: "VIEWER" },
    ],
  });
  const makeProject = (orgId: string, slug: string) => db.project.create({ data: { orgId, slug, name: slug } });
  const project = await makeProject(org.id, "web");
  const sibling = await makeProject(org.id, "api");
  const foreign = await makeProject(foreignOrg.id, "web");
  const makeSuite = (projectId: string) =>
    db.testSuite.create({ data: { projectId, name: "Checkout", filePath: "checkout.spec.ts" } });
  const suite = await makeSuite(project.id);
  const elsewhere = await makeSuite(foreign.id);
  const path = (id: string) => `/api/v1/projects/${id}/flaky-tests`;
  route = path(project.id);
  siblingRoute = path(sibling.id);
  foreignRoute = path(foreign.id);
  const caseData = {
    projectId: project.id,
    suiteId: suite.id,
    titlePath: ["Checkout"],
    title: "Completes checkout",
    lastStatus: "PASSED" as const,
    lastSeenAt,
    lastFlakyAt: lastSeenAt,
  };
  await db.testCase.createMany({
    data: [
      { ...caseData, id: ids[0], identifier: "other", flakyState: "FLAKY", flakyScore: 75 },
      { ...caseData, id: ids[1], identifier: "second", flakyState: "FLAKY", flakyScore: 75 },
      { ...caseData, id: ids[2], identifier: "highest", flakyState: "FLAKY", flakyScore: 100, isQuarantined: true },
      { ...caseData, id: ids[3], identifier: "suspected", flakyState: "SUSPECTED", flakyScore: 35, lastFlakyAt: null },
      { ...caseData, id: ids[4], identifier: "stable", flakyState: "STABLE", flakyScore: 0 },
      {
        ...caseData,
        projectId: foreign.id,
        suiteId: elsewhere.id,
        identifier: "foreign",
        flakyState: "FLAKY",
        flakyScore: 100,
      },
    ],
  });
});

afterAll(async () => {
  await app?.close();
});

async function page(suffix = "", path = route) {
  const response = await callAs(app, viewer, "GET", path + suffix);
  expect(response.statusCode).toBe(200);
  return response.json<{
    data: Array<{ id: string; flakyScore: number }>;
    meta: { cursor: string | null; limit: number };
  }>();
}

it("[SC-FLK-010] ranks both flagged states by score and safely pages across equal scores", async () => {
  const first = await page("?limit=2");
  expect(first.data.map((row) => row.id)).toEqual([ids[2], ids[0]]);
  expect(first.data[0]).toMatchObject({
    flakyScore: 100,
    isQuarantined: true,
    lastFlakyAt: lastSeenAt.toISOString(),
    suite: { name: "Checkout" },
  });
  expect(first.data[0]).not.toHaveProperty("latestFailure");
  expect(typeof first.meta.cursor).toBe("string");
  const last = await page(`?limit=2&cursor=${first.meta.cursor}`);
  expect(last.data.map((row) => [row.id, row.flakyScore])).toEqual([
    [ids[1], 75],
    [ids[3], 35],
  ]);
  expect(last.meta).toEqual({ cursor: null, limit: 2 });
  expect((await page()).meta).toEqual({ cursor: null, limit: 25 });
  expect(await page(`?cursor=${first.meta.cursor}`, siblingRoute)).toEqual({
    success: true,
    data: [],
    meta: { cursor: null, limit: 25 },
  });
});

it("[SC-FLK-010] requires a project Viewer and rejects invalid page parameters", async () => {
  expect((await callAs(app, null, "GET", route)).statusCode).toBe(401);
  expect((await callAs(app, outsider, "GET", route)).statusCode).toBe(404);
  expect((await callAs(app, viewer, "GET", foreignRoute)).statusCode).toBe(404);
  const badScore = Buffer.from(JSON.stringify({ id: ids[0], flakyScore: 101 })).toString("base64url");
  for (const query of ["limit=0", "limit=101", "limit=1&limit=2", "cursor=a", `cursor=${badScore}`, "unknown=1"]) {
    expect((await callAs(app, viewer, "GET", `${route}?${query}`)).statusCode, query).toBe(400);
  }
});
