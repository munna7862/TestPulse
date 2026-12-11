import { randomUUID } from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { changeQuarantine } from "../../src/modules/quarantine/change-quarantine.service";
import { openQuarantine } from "../../src/modules/quarantine/open-quarantine.service";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
let member: TestUser;
let viewer: TestUser;
let otherViewer: TestUser;
let orgId: string;
let projectId: string;
let siblingId: string;
let hiddenId: string;
const openedAt = new Date("2026-12-11T05:30:00Z");
const changedAt = new Date("2026-12-11T06:30:00Z");
const path = (project: string, record: string) => `/api/v1/projects/${project}/quarantines/${record}`;

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db);
  member = await createUser(app, db, "detail-member@example.test");
  viewer = await createUser(app, db, "detail-viewer@example.test");
  otherViewer = await createUser(app, db, "detail-other@example.test");
  const org = await db.organization.create({ data: { name: "Main", slug: "main" } });
  const outside = await db.organization.create({ data: { name: "Outside", slug: "outside" } });
  orgId = org.id;
  const newProject = (slug: string) => db.project.create({ data: { orgId, slug, name: slug } });
  projectId = (await newProject("primary")).id;
  siblingId = (await newProject("sibling")).id;
  hiddenId = (await newProject("hidden")).id;
  await db.orgMember.createMany({
    data: [
      { orgId, userId: member.id, role: "MEMBER" },
      { orgId, userId: viewer.id, role: "VIEWER" },
      { orgId: outside.id, userId: otherViewer.id, role: "VIEWER" },
    ],
  });
});

afterAll(async () => {
  await app?.close();
});

async function makeRecord(name: string, project = projectId) {
  const { db } = database;
  const suite = await db.testSuite.create({ data: { projectId: project, filePath: name + ".spec.ts", name } });
  const test = await db.testCase.create({
    data: {
      projectId: project,
      suiteId: suite.id,
      titlePath: [name],
      title: name,
      identifier: name,
      lastStatus: "FAILED",
      lastSeenAt: openedAt,
    },
  });
  const ctx = { orgId, projectId: project, userId: member.id };
  return openQuarantine(db, ctx, test.id, { reason: "Intermittent error" }, openedAt);
}

it("[SC-QUA-025] lets a Viewer read closed detail and the attributed audit without user profile data", async () => {
  const db = database.db;
  const record = await makeRecord("audit");
  const ctx = { orgId, projectId, userId: member.id };
  await changeQuarantine(db, ctx, record.id, { status: "RESOLVED", note: "Fixed" }, changedAt);
  const response = await callAs(app, viewer, "GET", path(projectId, record.id));
  expect(response.statusCode).toBe(200);
  const rows = await db.quarantineTransition.findMany({
    where: { quarantineId: record.id },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  expect(response.json()).toMatchObject({
    success: true,
    data: {
      id: record.id,
      projectId,
      testCaseId: record.testCaseId,
      closedAt: changedAt.toISOString(),
      closingNote: "Fixed",
      status: "RESOLVED",
      transitions: [
        {
          id: rows[0]?.id,
          fromStatus: "ACTIVE",
          toStatus: "RESOLVED",
          actorUserId: member.id,
          note: "Fixed",
          createdAt: changedAt.toISOString(),
        },
        {
          id: rows[1]?.id,
          fromStatus: null,
          toStatus: "ACTIVE",
          actorUserId: member.id,
          note: "Intermittent error",
          createdAt: openedAt.toISOString(),
        },
      ],
    },
    meta: { cursor: null, limit: 20 },
  });
  expect(response.body).not.toContain("detail-member@example.test");
});

it("[SC-QUA-026] denies anonymous requests and hides records or cursors outside the exact scope", async () => {
  const record = await makeRecord("target");
  const siblingRecord = await makeRecord("sibling", siblingId);
  const sameProjectRecord = await makeRecord("same-project");
  const hiddenRecord = await makeRecord("deleted", hiddenId);
  const db = database.db;
  await db.project.update({ where: { id: hiddenId }, data: { deletedAt: changedAt } });
  const siblingAudit = await db.quarantineTransition.findFirstOrThrow({ where: { quarantineId: siblingRecord.id } });
  const sameProjectAudit = await db.quarantineTransition.findFirstOrThrow({
    where: { quarantineId: sameProjectRecord.id },
  });
  const endpoint = path(projectId, record.id);
  const responses = await Promise.all([
    callAs(app, null, "GET", endpoint),
    callAs(app, otherViewer, "GET", endpoint),
    callAs(app, viewer, "GET", path(projectId, siblingRecord.id)),
    callAs(app, viewer, "GET", path(hiddenId, hiddenRecord.id)),
    callAs(app, viewer, "GET", endpoint + "?cursor=" + siblingAudit.id),
    callAs(app, viewer, "GET", endpoint + "?cursor=" + sameProjectAudit.id),
    callAs(app, viewer, "GET", endpoint + "?cursor=" + randomUUID()),
    callAs(app, viewer, "GET", endpoint + "?cursor=invalid"),
    callAs(app, viewer, "GET", endpoint + "?limit=101"),
    callAs(app, viewer, "GET", endpoint + "?limit=0"),
    callAs(app, viewer, "GET", endpoint + "?unexpected=x"),
  ]);
  expect(responses.map((v) => v.statusCode)).toEqual([401, 404, 404, 404, 404, 404, 404, 400, 400, 400, 400]);
});

it("[SC-QUA-027] pages equal timestamps by descending transition ID without duplicates or omission", async () => {
  const db = database.db;
  const record = await makeRecord("paging");
  const ctx = { orgId, projectId, userId: member.id };
  await changeQuarantine(db, ctx, record.id, { status: "INVESTIGATING" }, changedAt);
  await changeQuarantine(db, ctx, record.id, { status: "DISMISSED", note: "Not flaky" }, changedAt);
  const tied = await db.quarantineTransition.findMany({ where: { quarantineId: record.id, createdAt: changedAt } });
  const [firstId, secondId] = tied
    .map(({ id }) => id)
    .sort()
    .reverse();
  const opening = await db.quarantineTransition.findFirstOrThrow({
    where: { quarantineId: record.id, createdAt: openedAt },
  });
  const endpoint = path(projectId, record.id) + "?limit=1";
  for (const [cursor, id, next] of [
    [undefined, firstId, firstId],
    [firstId, secondId, secondId],
    [secondId, opening.id, null],
  ] as const) {
    const response = await callAs(app, viewer, "GET", endpoint + (cursor ? "&cursor=" + cursor : ""));
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ data: { transitions: [{ id }] }, meta: { cursor: next, limit: 1 } });
  }
});
