import { randomUUID } from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
let author: TestUser;
let first: string;
let second: string;
let external: string;
let deleted: string;
let projectId: string;
let caseId: string;
const path = () => `/api/v1/projects/${projectId}/test-cases/${caseId}/annotations`;

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db);
  author = await createUser(app, db, "mention-author@example.test");
  const org = await db.organization.create({ data: { slug: "mention-team", name: "Mention team" } });
  const other = await db.organization.create({ data: { slug: "mention-other", name: "Other team" } });
  const makeUser = (name: string, deletedAt?: Date) =>
    db.user.create({ data: { name, email: name + "@example.test", ...(deletedAt ? { deletedAt } : {}) } });
  first = (await makeUser("first")).id;
  second = (await makeUser("second")).id;
  external = (await makeUser("external")).id;
  deleted = (await makeUser("deleted", new Date())).id;
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: author.id, role: "MEMBER" },
      { orgId: org.id, userId: first, role: "VIEWER" },
      { orgId: org.id, userId: second, role: "MEMBER" },
      { orgId: org.id, userId: deleted, role: "VIEWER" },
      { orgId: other.id, userId: external, role: "MEMBER" },
    ],
  });
  projectId = (await db.project.create({ data: { orgId: org.id, slug: "current", name: "Current" } })).id;
  const suite = await db.testSuite.create({ data: { projectId, name: "Suite", filePath: "suite.spec.ts" } });
  caseId = (
    await db.testCase.create({
      data: {
        projectId,
        suiteId: suite.id,
        title: "Case",
        titlePath: ["Case"],
        identifier: "case",
        lastStatus: "FAILED",
        lastSeenAt: new Date(),
      },
    })
  ).id;
});

afterAll(async () => {
  await app?.close();
});

it("[SC-ANN-017] saves selected active members and pending events without leaking candidates", async () => {
  const missing = randomUUID();
  const body = "Would @first take a look?";
  const response = await callAs(app, author, "POST", path(), {
    body,
    mentionUserIds: [external, deleted, missing, author.id, first.toUpperCase()],
  });
  expect(response.statusCode).toBe(201);
  for (const value of [
    first,
    external,
    deleted,
    missing,
    "mentionUserIds",
    "mentionedUserIds",
    "external@example.test",
  ]) {
    expect(response.body).not.toContain(value);
  }
  const note = await database.db.annotation.findFirstOrThrow({ where: { body } });
  expect(note.mentionedUserIds).toEqual([first]);
  const events = await database.db.annotationMentionEvent.findMany({ where: { annotationId: note.id } });
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ recipientId: first, projectId, domainReceivedAt: null });
  // The author selecting themselves is dropped like any other ineligible candidate.
  expect(note.mentionedUserIds).not.toContain(author.id);
  const noSelection = "Typing @first alone does not select a recipient.";
  expect((await callAs(app, author, "POST", path(), { body: noSelection })).statusCode).toBe(201);
  const literal = await database.db.annotation.findFirstOrThrow({ where: { body: noSelection } });
  expect(literal.mentionedUserIds).toEqual([]);
  expect(await database.db.annotationMentionEvent.count({ where: { annotationId: literal.id } })).toBe(0);
});

it("[SC-ANN-017] replaces explicit selections, preserves omitted ones, and reuses prior event identities", async () => {
  const initialText = "Initial selected mentions";
  expect((await callAs(app, author, "POST", path(), { body: initialText, mentionUserIds: [first] })).statusCode).toBe(
    201,
  );
  const original = await database.db.annotation.findFirstOrThrow({ where: { body: initialText } });
  const firstEvent = await database.db.annotationMentionEvent.findFirstOrThrow({
    where: { annotationId: original.id },
  });
  const url = `${path()}/${original.id}`;
  const patch = async (body: string, mentionUserIds?: string[]) => {
    const response = await callAs(app, author, "PATCH", url, { body, ...(mentionUserIds ? { mentionUserIds } : {}) });
    expect(response.statusCode).toBe(200);
    return database.db.annotation.findUniqueOrThrow({ where: { id: original.id } });
  };
  expect((await patch("No selection change")).mentionedUserIds).toEqual([first]);
  expect((await patch("Cleared mentions", [])).mentionedUserIds).toEqual([]);
  expect((await patch("Re-selected", [external, second, first])).mentionedUserIds).toEqual([second, first]);
  const newEvents = await database.db.annotationMentionEvent.findMany({ where: { annotationId: original.id } });
  expect(newEvents).toHaveLength(2);
  expect(newEvents).toContainEqual(firstEvent);
  expect(newEvents.some(({ recipientId }) => recipientId === second)).toBe(true);
});

it("[SC-ANN-017] rejects malformed, duplicated and over-limit candidates without writing a comment", async () => {
  const body = "Rejected candidate selection";
  for (const mentionUserIds of [
    [first, first.toUpperCase()],
    ["not-id"],
    Array.from({ length: 21 }, () => randomUUID()),
  ]) {
    expect((await callAs(app, author, "POST", path(), { body, mentionUserIds })).statusCode).toBe(400);
  }
  expect(await database.db.annotation.count({ where: { body } })).toBe(0);
});

it("[SC-ANN-018] does not commit a new note or edit when event storage fails", async () => {
  const { db } = database;
  const original = await db.annotation.create({
    data: { projectId, testCaseId: caseId, authorId: author.id, body: "Before rollback" },
  });
  const createText = "Rejected when storage fails";
  await db.$executeRaw`CREATE FUNCTION reject_test_mention() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'simulated mention event write failure'; END;
  $$`;
  try {
    await db.$executeRaw`CREATE TRIGGER reject_test_mention BEFORE INSERT ON "AnnotationMentionEvent"
      FOR EACH ROW EXECUTE FUNCTION reject_test_mention()`;
    expect((await callAs(app, author, "POST", path(), { body: createText, mentionUserIds: [first] })).statusCode).toBe(
      500,
    );
    expect(
      (
        await callAs(app, author, "PATCH", `${path()}/${original.id}`, {
          body: "Rolled back edit",
          mentionUserIds: [first],
        })
      ).statusCode,
    ).toBe(500);
  } finally {
    await db.$executeRaw`DROP TRIGGER IF EXISTS reject_test_mention ON "AnnotationMentionEvent"`;
    await db.$executeRaw`DROP FUNCTION reject_test_mention()`;
  }
  expect(await db.annotation.count({ where: { body: createText } })).toBe(0);
  expect(await db.annotation.findUniqueOrThrow({ where: { id: original.id } })).toEqual(original);
  expect(await db.annotationMentionEvent.count({ where: { annotationId: original.id } })).toBe(0);
});
