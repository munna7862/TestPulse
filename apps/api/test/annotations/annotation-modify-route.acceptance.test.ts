import { randomUUID } from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import { AnnotationListResponseSchema } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
const createdAt = new Date("2026-12-10T08:00:00Z");
let app: FastifyInstance;
let viewer: TestUser;
let member: TestUser;
let admin: TestUser;
let outsider: TestUser;
let projectId: string;
let caseId: string;
let alternateCaseId: string;
let siblingId: string;
let siblingCaseId: string;
const list = (project = projectId, testCase = caseId) =>
  `/api/v1/projects/${project}/test-cases/${testCase}/annotations`;
const item = (id: string, project = projectId, testCase = caseId) => `${list(project, testCase)}/${id}`;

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
      lastSeenAt: createdAt,
    },
  });
  return row.id;
}

async function comment(authorId: string | null, options: { project?: string; testCase?: string; body?: string } = {}) {
  const { project = projectId, testCase = caseId, body = "Original note" } = options;
  return database.db.annotation.create({
    data: { projectId: project, testCaseId: testCase, body, authorId, createdAt },
  });
}

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db);
  viewer = await createUser(app, db, "modify-reader@example.test");
  member = await createUser(app, db, "modify-member@example.test");
  admin = await createUser(app, db, "modify-admin@example.test");
  outsider = await createUser(app, db, "modify-outsider@example.test");
  await db.user.update({ where: { id: member.id }, data: { name: "Original commenter" } });
  const org = await db.organization.create({ data: { name: "Modify comments", slug: "modify-comments" } });
  const foreign = await db.organization.create({ data: { name: "Other workspace", slug: "other-modify-comments" } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: member.id, role: "MEMBER" },
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
      { orgId: org.id, userId: admin.id, role: "ADMIN" },
      { orgId: foreign.id, userId: outsider.id, role: "MEMBER" },
    ],
  });
  projectId = (await db.project.create({ data: { orgId: org.id, slug: "selected", name: "Selected" } })).id;
  siblingId = (await db.project.create({ data: { orgId: org.id, slug: "sibling", name: "Sibling" } })).id;
  caseId = await createCase(projectId, "selected");
  alternateCaseId = await createCase(projectId, "alternate");
  siblingCaseId = await createCase(siblingId, "sibling");
});

afterAll(async () => {
  await app?.close();
});

it("[SC-ANN-002] edits an author's own note and keeps its identity, timestamps and metadata", async () => {
  const original = await comment(member.id);
  await database.db.annotation.update({ where: { id: original.id }, data: { mentionedUserIds: [admin.id] } });
  const body = "New **literal** text\n<code>same author</code>";
  const edited = await callAs(app, member, "PATCH", item(original.id), { body: `  ${body}  ` });
  expect(edited.statusCode).toBe(200);
  expect(edited.headers["cache-control"]).toBe("private, no-store");
  const row = await database.db.annotation.findUniqueOrThrow({ where: { id: original.id } });
  expect(row).toMatchObject({ body, createdAt, authorId: member.id, deletedAt: null, mentionedUserIds: [admin.id] });
  expect(row.editedAt?.getTime()).toBeGreaterThan(createdAt.getTime());
  expect(edited.json()).toEqual({
    success: true,
    data: {
      id: original.id,
      projectId,
      testCaseId: caseId,
      body,
      authorName: "Original commenter",
      authoredByRequester: true,
      createdAt: createdAt.toISOString(),
      editedAt: row.editedAt?.toISOString(),
    },
  });
});

it("[SC-ANN-002] lets authors and Admins soft-delete, while never returning removed notes", async () => {
  const own = await comment(member.id);
  const moderated = await comment(member.id, { body: "Moderated note" });
  const anonymous = await comment(null, { body: "Former member's note" });
  for (const [actor, id] of [
    [member, own.id],
    [admin, moderated.id],
    [admin, anonymous.id],
  ] as const) {
    const deletion = await callAs(app, actor, "DELETE", item(id));
    expect(deletion.statusCode).toBe(204);
    expect(deletion.body).toBe("");
    expect(deletion.headers["cache-control"]).toBe("private, no-store");
    const row = await database.db.annotation.findUniqueOrThrow({ where: { id } });
    expect(row.deletedAt).toBeInstanceOf(Date);
    expect(row.editedAt).toBeNull();
    expect((await callAs(app, actor, "DELETE", item(id))).statusCode).toBe(404);
  }
  expect((await callAs(app, member, "PATCH", item(own.id), { body: "No restore" })).statusCode).toBe(404);
  const response = await callAs(app, viewer, "GET", list());
  expect(response.statusCode).toBe(200);
  const feed = AnnotationListResponseSchema.parse(response.json());
  for (const row of [own, moderated, anonymous]) expect(feed.data.map(({ id }) => id)).not.toContain(row.id);
});

it("[SC-ANN-002] rejects other authors, low roles, missing scope and malformed edits without writing", async () => {
  const own = await comment(member.id, { body: "Not for someone else to change" });
  const other = await comment(admin.id);
  const sibling = await comment(member.id, { project: siblingId, testCase: siblingCaseId });
  const alternate = await comment(member.id, { testCase: alternateCaseId });
  const body = { body: "Unapproved change" };
  const denied = await Promise.all([
    callAs(app, member, "PATCH", item(other.id), body),
    callAs(app, member, "DELETE", item(other.id)),
    callAs(app, admin, "PATCH", item(own.id), body),
    callAs(app, viewer, "PATCH", item(own.id), body),
    callAs(app, viewer, "DELETE", item(own.id)),
    callAs(app, outsider, "DELETE", item(own.id)),
    callAs(app, null, "PATCH", item(own.id), body),
    callAs(app, member, "PATCH", item(sibling.id), body),
    callAs(app, member, "DELETE", item(alternate.id)),
    callAs(app, member, "PATCH", item(randomUUID()), body),
    callAs(app, member, "PATCH", item(own.id), { body: "  " }),
    callAs(app, member, "PATCH", item(own.id), { body: "a\u0000b" }),
    callAs(app, member, "PATCH", item(own.id), { ...body, authorId: admin.id }),
    callAs(app, member, "PATCH", item(own.id), { body: "x".repeat(5001) }),
  ]);
  expect(denied.map(({ statusCode }) => statusCode)).toEqual([
    403, 403, 403, 403, 403, 404, 401, 404, 404, 404, 400, 400, 400, 400,
  ]);
  for (const response of denied) expect(response.body).not.toContain(own.body);
  const written = await database.db.annotation.findMany({
    where: { id: { in: [own.id, other.id, sibling.id, alternate.id] } },
  });
  expect(written).toHaveLength(4);
  for (const row of written) expect(row).toMatchObject({ editedAt: null, deletedAt: null });
  expect(written.find(({ id }) => id === own.id)?.body).toBe(own.body);
});

it("[SC-ANN-002] never resurrects a deleted note when edit and delete are requested together", async () => {
  const note = await comment(member.id);
  const [edit, remove] = await Promise.all([
    callAs(app, member, "PATCH", item(note.id), { body: "Concurrent edit" }),
    callAs(app, admin, "DELETE", item(note.id)),
  ]);
  expect([200, 404, 409]).toContain(edit.statusCode);
  expect([204, 409]).toContain(remove.statusCode);
  if (remove.statusCode === 409) {
    expect(edit.statusCode).toBe(200);
    expect((await callAs(app, admin, "DELETE", item(note.id))).statusCode).toBe(204);
  }
  expect((await database.db.annotation.findUniqueOrThrow({ where: { id: note.id } })).deletedAt).toBeInstanceOf(Date);
  expect((await callAs(app, member, "PATCH", item(note.id), { body: "No restore" })).statusCode).toBe(404);
});
