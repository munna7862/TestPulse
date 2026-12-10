import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
let viewer: TestUser;
let outsider: TestUser;
let base: string;
let siblingPath: string;
let foreignPath: string;
let suiteId: string;
let siblingSuiteId: string;
const caseId = (index: number) => `01950000-0000-7000-8000-00000000000${index + 1}`;
const ids = [0, 1, 2, 3].map(caseId);

beforeAll(async () => {
  const db = database.db;
  app = await createOrgTestApp(db);
  viewer = await createUser(app, db, "list-viewer@example.test");
  outsider = await createUser(app, db, "list-outsider@example.test");
  const org = await db.organization.create({ data: { slug: "search", name: "Search" } });
  const foreignOrg = await db.organization.create({ data: { slug: "outside", name: "Outside" } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
      { orgId: foreignOrg.id, userId: outsider.id, role: "VIEWER" },
    ],
  });
  const project = await db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } });
  const sibling = await db.project.create({ data: { orgId: org.id, name: "API", slug: "api" } });
  const foreign = await db.project.create({ data: { orgId: foreignOrg.id, name: "Web", slug: "web" } });
  const createSuite = (projectId: string, key: string) =>
    db.testSuite.create({ data: { projectId, name: key, filePath: `tests/${key}.spec.ts` } });
  const suite = await createSuite(project.id, "checkout");
  const second = await createSuite(project.id, "other");
  const adjacent = await createSuite(sibling.id, "checkout");
  const remote = await createSuite(foreign.id, "checkout");
  suiteId = suite.id;
  siblingSuiteId = adjacent.id;
  const exactTitle = "Checkout 100%_off";
  const titles = [exactTitle, "Checkout 100xxoff", "Checkout refunds", "Profile updates"];
  await db.testCase.createMany({
    data: [
      ...titles.map((title, i) => ({
        id: caseId(i),
        projectId: project.id,
        suiteId: i === 2 ? second.id : suite.id,
        identifier: String(i),
        title,
        titlePath: [title],
        labels: i === 1 ? ["smoke-extra"] : ["smoke"],
        lastStatus: i === 2 ? ("PASSED" as const) : ("FAILED" as const),
        flakyState: i === 3 ? ("STABLE" as const) : ("FLAKY" as const),
        isQuarantined: i !== 1,
        lastSeenAt: new Date("2026-12-10T00:00:00Z"),
      })),
      ...[adjacent, remote].map((s) => ({
        projectId: s.projectId,
        suiteId: s.id,
        identifier: "elsewhere",
        title: exactTitle,
        titlePath: [exactTitle],
        lastStatus: "FAILED" as const,
        lastSeenAt: new Date("2026-12-10T00:00:00Z"),
      })),
    ],
  });
  const path = (id: string) => `/api/v1/projects/${id}/test-cases`;
  base = path(project.id);
  siblingPath = path(sibling.id);
  foreignPath = path(foreign.id);
});

afterAll(async () => {
  await app?.close();
});

async function page(query = "", path = base) {
  const response = await callAs(app, viewer, "GET", `${path}${query ? "?" + query : ""}`);
  expect(response.statusCode).toBe(200);
  return response.json<{
    data: Array<{ id: string; title: string }>;
    meta: { limit: number; cursor: string | null };
  }>();
}

it("[SC-QRY-005] walks bounded pages in stable order and returns only the selected project's cases", async () => {
  const first = await page("q=CHECKOUT&limit=2");
  expect(first.data.map((row) => row.id)).toEqual(ids.slice(0, 2));
  expect(first.data[0]).toMatchObject({ title: "Checkout 100%_off", suite: { id: suiteId, name: "checkout" } });
  expect(first.data[0]).not.toHaveProperty("latestFailure");
  expect(first.meta.limit).toBe(2);
  expect(typeof first.meta.cursor).toBe("string");
  const last = await page(`q=CHECKOUT&limit=2&cursor=${first.meta.cursor}`);
  expect(last.data.map((row) => row.id)).toEqual([ids[2]]);
  expect(last.meta).toEqual({ limit: 2, cursor: null });
  expect((await page()).meta).toEqual({ limit: 25, cursor: null });
  expect((await page("", siblingPath)).data).toHaveLength(1);
});

it("[SC-QRY-005] combines exact filters and treats search punctuation literally", async () => {
  expect((await page("q=%25_")).data.map((row) => row.id)).toEqual([ids[0]]);
  expect((await page("q=%5C")).data).toEqual([]);
  expect((await page("label=smoke")).data.map((row) => row.id)).toEqual([ids[0], ids[2], ids[3]]);
  expect((await page("quarantined=false")).data.map((row) => row.id)).toEqual([ids[1]]);
  const filtered = await page(`q=check&flakyState=FLAKY&quarantined=true&label=smoke&suite=${suiteId}&status=FAILED`);
  expect(filtered.data.map((row) => row.id)).toEqual([ids[0]]);
  expect((await page(`suite=${siblingSuiteId}`)).data).toEqual([]);
});

it("[SC-QRY-005] rejects invalid inputs and requires project membership", async () => {
  for (const query of [
    "q=%00",
    "q=%20",
    "q=" + "a".repeat(201),
    "q=a&q=b",
    "quarantined=1",
    "flakyState=UNKNOWN",
    "status=RUNNING",
    "suite=checkout",
    "limit=101",
    "cursor=a",
    "extra=1",
  ]) {
    expect((await callAs(app, viewer, "GET", `${base}?${query}`)).statusCode, query).toBe(400);
  }
  expect((await callAs(app, null, "GET", base)).statusCode).toBe(401);
  const denied = await callAs(app, outsider, "GET", base);
  expect(denied.statusCode).toBe(404);
  expect((await callAs(app, viewer, "GET", foreignPath)).statusCode).toBe(404);
});
