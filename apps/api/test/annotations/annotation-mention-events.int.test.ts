import { randomUUID } from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  receiveAnnotationMentionEvent,
  sweepAnnotationMentionEvents,
} from "../../src/queues/annotation-mention-delivery";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

// FR-ANN-03: a mention of a workspace member becomes one `annotation.mentioned` job and one notification;
// a person from another workspace is ignored without any sign that they exist.
const database = useTestDatabase();
const now = new Date("2026-12-27T01:00:00Z");
let app: FastifyInstance;
let author: TestUser;
let teammate: string;
let outsider: string;
let orgId: string;
let projectId: string;
let caseId: string;
const notesPath = () => `/api/v1/projects/${projectId}/test-cases/${caseId}/annotations`;

function recordingQueue() {
  const jobs: { name: string; data: unknown; jobId: string | undefined }[] = [];
  return {
    jobs,
    enqueue: async (name: string, data: unknown, options?: { jobId?: string }) => {
      jobs.push({ name, data, jobId: options?.jobId });
      return options?.jobId ?? name;
    },
  };
}

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db);
  author = await createUser(app, db, "events-author@example.test");
  const org = await db.organization.create({ data: { slug: "events-team", name: "Events team" } });
  const otherOrg = await db.organization.create({ data: { slug: "events-other", name: "Other team" } });
  orgId = org.id;
  teammate = (await db.user.create({ data: { name: "teammate", email: "events-teammate@example.test" } })).id;
  outsider = (await db.user.create({ data: { name: "outsider", email: "events-outsider@example.test" } })).id;
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: author.id, role: "MEMBER" },
      { orgId: org.id, userId: teammate, role: "VIEWER" },
      { orgId: otherOrg.id, userId: outsider, role: "MEMBER" },
    ],
  });
  projectId = (await db.project.create({ data: { orgId: org.id, slug: "events", name: "Events" } })).id;
  const suite = await db.testSuite.create({ data: { projectId, name: "Suite", filePath: "suite.spec.ts" } });
  caseId = (
    await db.testCase.create({
      data: {
        projectId,
        suiteId: suite.id,
        title: "Checkout",
        titlePath: ["Checkout"],
        identifier: "checkout",
        lastStatus: "FAILED",
        lastSeenAt: now,
      },
    })
  ).id;
});

afterAll(async () => {
  await app?.close();
});

it("[SC-ANN-003] a mention of a workspace member enqueues one annotation.mentioned job and notifies them", async () => {
  const { db } = database;
  const response = await callAs(app, author, "POST", notesPath(), {
    body: "@teammate can you check the retry?",
    mentionUserIds: [teammate],
  });
  expect(response.statusCode).toBe(201);
  const note = await db.annotation.findFirstOrThrow({ where: { body: "@teammate can you check the retry?" } });
  const event = await db.annotationMentionEvent.findFirstOrThrow({ where: { annotationId: note.id } });
  expect(event).toMatchObject({ recipientId: teammate, projectId, domainReceivedAt: null });

  const queue = recordingQueue();
  await sweepAnnotationMentionEvents(db, queue);
  const data = { eventId: event.id, orgId, projectId };
  expect(queue.jobs).toEqual([{ name: "annotation.mentioned", data, jobId: `annotation.mentioned_${event.id}` }]);

  const created = await receiveAnnotationMentionEvent(db, data, now);
  expect(created).toHaveLength(1);
  const notification = await db.notification.findFirstOrThrow({ where: { userId: teammate } });
  expect(notification).toMatchObject({ orgId, projectId, type: "annotation.mentioned" });
  expect(notification.linkPath).toContain(caseId);

  // Received once: a second sweep sends nothing and a duplicate job creates nothing.
  const again = recordingQueue();
  await sweepAnnotationMentionEvents(db, again);
  expect(again.jobs).toEqual([]);
  expect(await receiveAnnotationMentionEvent(db, data, now)).toEqual([]);
  expect(await db.notification.count({ where: { userId: teammate } })).toBe(1);
});

it("[SC-ANN-004] a mention of someone only in another workspace is ignored and gives no hint they exist", async () => {
  const { db } = database;
  const strangerBody = "@outsider please look";
  const unknownBody = "@nobody please look";
  const stranger = await callAs(app, author, "POST", notesPath(), { body: strangerBody, mentionUserIds: [outsider] });
  const unknown = await callAs(app, author, "POST", notesPath(), { body: unknownBody, mentionUserIds: [randomUUID()] });

  // The same answer as for an id that belongs to nobody, and nothing about the other workspace's member.
  expect(stranger.statusCode).toBe(201);
  expect(unknown.statusCode).toBe(201);
  const shape = (value: unknown): unknown =>
    value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)]))
      : typeof value;
  expect(shape(stranger.json())).toEqual(shape(unknown.json()));
  for (const hint of [outsider, "outsider@example.test", "events-outsider", "Other team"]) {
    expect(stranger.body).not.toContain(hint);
  }

  const note = await db.annotation.findFirstOrThrow({ where: { body: strangerBody } });
  expect(note.mentionedUserIds).toEqual([]);
  expect(await db.annotationMentionEvent.count({ where: { annotationId: note.id } })).toBe(0);
  const queue = recordingQueue();
  await sweepAnnotationMentionEvents(db, queue);
  expect(queue.jobs).toEqual([]);
  expect(await db.notification.count({ where: { userId: outsider } })).toBe(0);
});
