import { randomUUID } from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
let viewer: TestUser;
let outsider: TestUser;
let projectId: string;
let siblingId: string;
let hiddenId: string;
let emptyId: string;
let largeId: string;
const from = new Date("2026-12-11T05:30:00Z");
const due = new Date("2026-12-25T05:30:00Z");
const ids = ["01950000-0000-7000-8000-000000000a01", "01950000-0000-7000-8000-000000000a02"] as const;
const path = (project = projectId) => `/api/v1/projects/${project}/quarantines/export.csv`;

async function createCase(projectId: string, title: string) {
  const { db } = database;
  const suite = await db.testSuite.create({ data: { projectId, name: "Export", filePath: "export.spec.ts" } });
  return db.testCase.create({
    data: {
      projectId,
      suiteId: suite.id,
      identifier: randomUUID(),
      title,
      titlePath: [title],
      lastStatus: "FAILED",
      lastSeenAt: from,
    },
  });
}

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db);
  viewer = await createUser(app, db, "export-viewer@example.test");
  outsider = await createUser(app, db, "export-outsider@example.test");
  const org = await db.organization.create({ data: { name: "Export", slug: "csv-export" } });
  await db.orgMember.create({ data: { orgId: org.id, userId: viewer.id, role: "VIEWER" } });
  const project = (slug: string) => db.project.create({ data: { orgId: org.id, slug, name: slug } });
  projectId = (await project("primary")).id;
  siblingId = (await project("sibling")).id;
  hiddenId = (await project("hidden")).id;
  emptyId = (await project("empty")).id;
  largeId = (await project("large")).id;
  await db.project.update({ where: { id: hiddenId }, data: { deletedAt: from } });
  const primary = await createCase(projectId, " =1+1");
  const sibling = await createCase(siblingId, "Sibling record");
  const fixture = { projectId, testCaseId: primary.id, createdById: viewer.id, slaDueAt: due, createdAt: from };
  await db.quarantineRecord.createMany({
    data: [
      { ...fixture, id: ids[0], reason: 'Active, in "CI"', status: "ACTIVE" },
      {
        ...fixture,
        id: ids[1],
        reason: "+1",
        status: "RESOLVED",
        closedAt: due,
        closingNote: "Checked\nwith CI",
        escalatedAt: due,
      },
      { ...fixture, projectId: siblingId, testCaseId: sibling.id, reason: "Sibling only", status: "ACTIVE" },
    ],
  });
});
afterAll(async () => {
  await app?.close();
});

it("[SC-QUA-064] exports scoped rows in stable order with formula-safe cells and exact filters", async () => {
  const result = await callAs(app, viewer, "GET", path());
  expect(result.statusCode).toBe(200);
  expect(result.headers["content-type"]).toBe("text/csv; charset=utf-8");
  expect(result.headers["content-disposition"]).toBe('attachment; filename="quarantines.csv"');
  expect(result.headers["cache-control"]).toBe("private, no-store");
  expect(result.headers["x-content-type-options"]).toBe("nosniff");
  expect(result.body).toContain('"quarantineId","projectId","testCaseId","testCaseTitle"');
  expect(result.body.indexOf(ids[1])).toBeGreaterThan(0);
  expect(result.body.indexOf(ids[0])).toBeGreaterThan(result.body.indexOf(ids[1]));
  expect(result.body).toContain(`"' =1+1","RESOLVED","'+1"`);
  expect(result.body).toContain('"Active, in ""CI"""');
  expect(result.body).toContain('"Checked\nwith CI"');
  expect(result.body).not.toMatch(/Sibling|export-viewer@example/);
  expect(result.body.endsWith("\r\n")).toBe(true);

  const filtered = await callAs(app, viewer, "GET", path() + "?status=RESOLVED&escalated=true&overdue=false");
  expect(filtered.statusCode).toBe(200);
  expect(filtered.body).toContain(ids[1]);
  expect(filtered.body).not.toContain(ids[0]);
  expect((await callAs(app, viewer, "GET", path() + "?limit=2")).statusCode).toBe(400);
  expect((await callAs(app, viewer, "GET", path() + "?escalated=true&escalated=false")).statusCode).toBe(400);
});

it("[SC-QUA-065] rejects unauthorized scope and oversized exports without returning an attachment", async () => {
  const denied = await Promise.all([
    callAs(app, null, "GET", path()),
    callAs(app, outsider, "GET", path()),
    callAs(app, viewer, "GET", path(hiddenId)),
  ]);
  expect(denied.map(({ statusCode }) => statusCode)).toEqual([401, 404, 404]);
  for (const response of denied) expect(response.headers["content-disposition"]).toBeUndefined();

  const empty = await callAs(app, viewer, "GET", path(emptyId));
  expect(empty.statusCode).toBe(200);
  expect(empty.body.split("\r\n")).toHaveLength(2);

  const test = await createCase(largeId, "Quarantine export cap");
  await database.db.quarantineRecord.createMany({
    data: Array.from({ length: 2001 }, () => ({
      projectId: largeId,
      testCaseId: test.id,
      createdById: viewer.id,
      status: "RESOLVED",
      reason: "Past test quarantine",
      createdAt: from,
      slaDueAt: due,
      closedAt: due,
      closingNote: "Closed",
    })),
  });
  const tooLarge = await callAs(app, viewer, "GET", path(largeId));
  expect(tooLarge.statusCode).toBe(413);
  expect(tooLarge.headers["content-disposition"]).toBeUndefined();
  expect(tooLarge.json()).toMatchObject({ success: false, error: { code: "PAYLOAD_TOO_LARGE" } });
  const narrowed = await callAs(app, viewer, "GET", path(largeId) + "?status=ACTIVE");
  expect(narrowed.statusCode).toBe(200);
  expect(narrowed.body.split("\r\n")).toHaveLength(2);
});
