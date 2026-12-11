import { randomUUID } from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import { AnnotationListResponseSchema } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
let viewer: TestUser;
let member: TestUser;
let outsider: TestUser;
let orgId: string;
let projectId: string;
let caseId: string;
let siblingCaseId: string;
let removedProjectId: string;
let removedCaseId: string;
const path = (project = projectId, testCase = caseId) =>
  `/api/v1/projects/${project}/test-cases/${testCase}/annotations`;

const emitAnnotationCreated = vi.fn(async (event: { payload: { annotationId: string } }) => {
  return (await database.db.annotation.count({ where: { id: event.payload.annotationId } })) === 1;
});

async function createCase(projectId: string, title: string) {
  const { db } = database;
  const suite = await db.testSuite.create({ data: { projectId, name: title, filePath: `${title}.spec.ts` } });
  const row = await db.testCase.create({
    data: {
      projectId,
      suiteId: suite.id,
      title,
      titlePath: [title],
      identifier: title,
      lastStatus: "FAILED",
      lastSeenAt: new Date(),
    },
  });
  return row.id;
}

beforeAll(async () => {
  const { db } = database;
  const realtimePublisher = { emit: vi.fn(), emitAnnotationCreated };
  app = await createOrgTestApp(db, { realtimePublisher });
  viewer = await createUser(app, db, "annotations-reader@example.test");
  member = await createUser(app, db, "annotations-writer@example.test");
  outsider = await createUser(app, db, "annotations-elsewhere@example.test");
  await db.user.update({ where: { id: member.id }, data: { name: "Comment Writer" } });
  const org = await db.organization.create({ data: { name: "Commenting", slug: "commenting" } });
  const foreign = await db.organization.create({ data: { name: "Elsewhere", slug: "commenting-elsewhere" } });
  orgId = org.id;
  await db.orgMember.createMany({
    data: [
      { orgId, userId: member.id, role: "MEMBER" },
      { orgId, userId: viewer.id, role: "VIEWER" },
      { orgId: foreign.id, userId: outsider.id, role: "MEMBER" },
    ],
  });
  projectId = (await db.project.create({ data: { orgId, slug: "active", name: "Active" } })).id;
  const sibling = await db.project.create({ data: { orgId, slug: "sibling", name: "Sibling" } });
  const removed = await db.project.create({
    data: { orgId, slug: "removed", name: "Removed", deletedAt: new Date() },
  });
  removedProjectId = removed.id;
  caseId = await createCase(projectId, "selected");
  siblingCaseId = await createCase(sibling.id, "sibling");
  removedCaseId = await createCase(removedProjectId, "removed");
});

afterAll(async () => {
  await app?.close();
});

it("[SC-ANN-001] stores a Member's literal comment before publishing a lean event", async () => {
  const body = "First line\n**Second line** <code>@someone</code>";
  const res = await callAs(app, member, "POST", path(), { body: `  ${body} \n` });
  expect(res.statusCode).toBe(201);
  expect(res.headers["cache-control"]).toBe("private, no-store");
  const written = await database.db.annotation.findFirstOrThrow({ where: { body } });
  const createdAt = written.createdAt.toISOString();
  expect(written).toMatchObject({ projectId, testCaseId: caseId, authorId: member.id, mentionedUserIds: [] });
  expect(res.json()).toEqual({
    success: true,
    data: {
      id: written.id,
      projectId,
      testCaseId: caseId,
      body,
      authorName: "Comment Writer",
      authoredByRequester: true,
      createdAt,
      editedAt: null,
    },
  });
  expect(emitAnnotationCreated).toHaveBeenCalledExactlyOnceWith({
    orgId,
    projectId,
    occurredAt: createdAt,
    payload: { annotationId: written.id, testCaseId: caseId, authorId: member.id },
  });
  await expect(emitAnnotationCreated.mock.results[0]?.value).resolves.toBe(true);
});

it("[SC-ANN-001] denies writes from Viewers, outsiders and callers targeting another or deleted case scope", async () => {
  const before = await database.db.annotation.count();
  const events = emitAnnotationCreated.mock.calls.length;
  const body = { body: "Should not be stored" };
  expect(
    (
      await Promise.all([
        callAs(app, viewer, "POST", path(), body),
        callAs(app, outsider, "POST", path(), body),
        callAs(app, null, "POST", path(), body),
        callAs(app, member, "POST", path(projectId, siblingCaseId), body),
        callAs(app, member, "POST", path(projectId, randomUUID()), body),
        callAs(app, member, "POST", path(removedProjectId, removedCaseId), body),
      ])
    ).map(({ statusCode }) => statusCode),
  ).toEqual([403, 404, 401, 404, 404, 404]);
  expect(await database.db.annotation.count()).toBe(before);
  expect(emitAnnotationCreated.mock.calls).toHaveLength(events);
});

it("[SC-ANN-001] rejects blank or invalid text and never accepts client-supplied author or scope", async () => {
  const before = await database.db.annotation.count();
  const events = emitAnnotationCreated.mock.calls.length;
  for (const payload of [
    {},
    { body: 12 },
    { body: "  \r\n " },
    { body: "x".repeat(5001) },
    { body: "a\u0000b" },
    { body: "Note", authorId: viewer.id },
    { body: "Note", projectId, testCaseId: caseId },
  ]) {
    expect((await callAs(app, member, "POST", path(), payload)).statusCode).toBe(400);
  }
  expect(await database.db.annotation.count()).toBe(before);
  expect(emitAnnotationCreated.mock.calls).toHaveLength(events);
});

it("[SC-ANN-001] retains a boundary-length comment when realtime delivery fails", async () => {
  emitAnnotationCreated.mockRejectedValueOnce(new Error("Publisher unavailable"));
  const body = "x".repeat(5000);
  const res = await callAs(app, member, "POST", path(), { body });
  expect(res.statusCode).toBe(201);
  const committed = await database.db.annotation.findFirstOrThrow({ where: { body } });
  expect(res.json()).toMatchObject({ data: { id: committed.id, body } });
  const feed = await callAs(app, viewer, "GET", path());
  expect(feed.statusCode).toBe(200);
  const page = AnnotationListResponseSchema.parse(feed.json());
  expect(page.data).toContainEqual(expect.objectContaining({ id: committed.id, authoredByRequester: false, body }));
});
