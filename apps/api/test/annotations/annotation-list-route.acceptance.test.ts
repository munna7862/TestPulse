import { randomUUID } from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
let viewer: TestUser;
let contributor: TestUser;
let outsider: TestUser;
let projectId: string;
let siblingId: string;
let caseId: string;
let alternateCaseId: string;
let siblingCaseId: string;
let hiddenId: string;
let hiddenCaseId: string;
const ids = [
  "01950000-0000-7000-8000-000000000b01",
  "01950000-0000-7000-8000-000000000b02",
  "01950000-0000-7000-8000-000000000b03",
  "01950000-0000-7000-8000-000000000b04",
  "01950000-0000-7000-8000-000000000b05",
  "01950000-0000-7000-8000-000000000b06",
] as const;
const createdAt = new Date("2026-12-11T08:00:00Z");
const updatedAt = new Date("2026-12-11T09:00:00Z");
let contributorName: string;
const path = (project = projectId, testCase = caseId) =>
  `/api/v1/projects/${project}/test-cases/${testCase}/annotations`;

async function createCase(projectId: string, title: string) {
  const { db } = database;
  const suite = await db.testSuite.create({ data: { projectId, name: title, filePath: `${title}.spec.ts` } });
  return (
    await db.testCase.create({
      data: {
        projectId,
        suiteId: suite.id,
        title,
        titlePath: [title],
        identifier: title,
        lastStatus: "FAILED",
        lastSeenAt: createdAt,
      },
    })
  ).id;
}

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db);
  viewer = await createUser(app, db, "annotation-viewer@example.test");
  contributor = await createUser(app, db, "annotation-member@example.test");
  outsider = await createUser(app, db, "annotation-outsider@example.test");
  contributorName = (await db.user.update({ where: { id: contributor.id }, data: { name: "Member display name" } }))
    .name;
  await db.user.update({ where: { id: outsider.id }, data: { name: "Private name elsewhere" } });
  const org = await db.organization.create({ data: { name: "Annotations", slug: "annotations" } });
  const foreign = await db.organization.create({ data: { name: "Elsewhere", slug: "annotation-elsewhere" } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
      { orgId: org.id, userId: contributor.id, role: "MEMBER" },
      { orgId: foreign.id, userId: outsider.id, role: "MEMBER" },
    ],
  });
  projectId = (await db.project.create({ data: { orgId: org.id, slug: "primary", name: "Primary" } })).id;
  siblingId = (await db.project.create({ data: { orgId: org.id, slug: "sibling", name: "Sibling" } })).id;
  hiddenId = (
    await db.project.create({ data: { orgId: org.id, slug: "hidden", name: "Hidden", deletedAt: updatedAt } })
  ).id;
  caseId = await createCase(projectId, "selected");
  alternateCaseId = await createCase(projectId, "alternate");
  siblingCaseId = await createCase(siblingId, "sibling");
  hiddenCaseId = await createCase(hiddenId, "hidden");
  const row = { projectId, testCaseId: caseId, createdAt, authorId: contributor.id };
  await db.annotation.createMany({
    data: [
      { ...row, id: ids[0], body: "Oldest", authorId: null },
      {
        ...row,
        id: ids[1],
        body: "Original **text**, no rendered HTML",
        editedAt: updatedAt,
        mentionedUserIds: [outsider.id],
      },
      { ...row, id: ids[2], body: "Former author", authorId: outsider.id },
      { ...row, id: ids[3], body: "Removed note", deletedAt: updatedAt },
      { ...row, id: ids[4], testCaseId: alternateCaseId, body: "Alternate only" },
      { ...row, id: ids[5], projectId: siblingId, testCaseId: siblingCaseId, body: "Sibling only" },
    ],
  });
});
afterAll(async () => {
  await app?.close();
});

it("[SC-ANN-011] pages live comments by stable ID ties and redacts identity details", async () => {
  const result = await callAs(app, viewer, "GET", path() + "?limit=2");
  expect(result.statusCode).toBe(200);
  expect(result.json()).toEqual({
    success: true,
    data: [
      {
        id: ids[2],
        projectId,
        testCaseId: caseId,
        body: "Former author",
        authorName: null,
        authoredByRequester: false,
        createdAt: createdAt.toISOString(),
        editedAt: null,
      },
      {
        id: ids[1],
        projectId,
        testCaseId: caseId,
        body: "Original **text**, no rendered HTML",
        authorName: contributorName,
        authoredByRequester: false,
        createdAt: createdAt.toISOString(),
        editedAt: updatedAt.toISOString(),
      },
    ],
    meta: { cursor: ids[1], limit: 2 },
  });
  for (const secret of [contributor.id, outsider.id, "Private name elsewhere", "Removed note", "Sibling only"]) {
    expect(result.body).not.toContain(secret);
  }
  const next = await callAs(app, viewer, "GET", path() + "?limit=2&cursor=" + ids[1]);
  expect(next.statusCode).toBe(200);
  expect(next.json()).toMatchObject({ data: [{ id: ids[0], authorName: null }], meta: { cursor: null, limit: 2 } });
  const own = await callAs(app, contributor, "GET", path());
  expect(own.statusCode).toBe(200);
  expect(own.json()).toMatchObject({
    data: [
      { id: ids[2], authoredByRequester: false },
      { id: ids[1], authoredByRequester: true },
      { id: ids[0], authoredByRequester: false },
    ],
    meta: { cursor: null, limit: 20 },
  });
});

it("[SC-ANN-012] protects case, sibling and deleted-project boundaries before returning comment data", async () => {
  const responses = await Promise.all([
    callAs(app, null, "GET", path()),
    callAs(app, outsider, "GET", path()),
    callAs(app, viewer, "GET", path(projectId, siblingCaseId)),
    callAs(app, viewer, "GET", path(hiddenId, hiddenCaseId)),
    callAs(app, viewer, "GET", path(projectId, randomUUID())),
  ]);
  expect(responses.map(({ statusCode }) => statusCode)).toEqual([401, 404, 404, 404, 404]);
  for (const res of responses) expect(res.body).not.toContain("Former author");
  const sibling = await callAs(app, viewer, "GET", path(siblingId, siblingCaseId));
  expect(sibling.statusCode).toBe(200);
  expect(sibling.json()).toMatchObject({ data: [{ id: ids[5] }] });
  expect(sibling.body).not.toContain(ids[2]);
});

it("[SC-ANN-013] rejects malformed, deleted or unrelated cursors and enforces the page limit", async () => {
  for (const query of ["?limit=0", "?limit=101", "?limit=1&limit=2", "?cursor=invalid", "?extra=1"]) {
    expect((await callAs(app, viewer, "GET", path() + query)).statusCode).toBe(400);
  }
  for (const cursor of [ids[3], ids[4], ids[5], randomUUID()]) {
    const response = await callAs(app, viewer, "GET", path() + "?cursor=" + cursor);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
  }
  const max = await callAs(app, viewer, "GET", path() + "?limit=100");
  expect(max.statusCode).toBe(200);
  expect(max.json()).toMatchObject({ meta: { limit: 100, cursor: null } });
});
