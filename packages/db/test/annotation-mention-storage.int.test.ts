import { findPendingAnnotationMentionEvents } from "../src/pending-annotation-mention-events";
import { expect, it } from "vitest";
import { createTenantDb } from "../src/tenant-client";
import { TenantScopeError } from "../src/tenant-scope";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();
const now = new Date("2026-12-11T01:00:00.000Z");

async function fixture(name: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Mentions", slug: name } });
  const external = await db.organization.create({ data: { name: "Elsewhere", slug: name + "-elsewhere" } });
  const recipient = await db.user.create({ data: { name: "Recipient", email: name + "@example.test" } });
  await db.orgMember.create({ data: { orgId: org.id, userId: recipient.id, role: "VIEWER" } });
  async function note(orgId: string, slug: string) {
    const project = await db.project.create({ data: { orgId, slug, name: slug } });
    const scoped = createTenantDb(db, { orgId, projectId: project.id });
    const suite = await scoped.testSuite.create({
      data: { projectId: project.id, name: "Suite", filePath: "suite.spec.ts" },
    });
    const test = await scoped.testCase.create({
      data: {
        projectId: project.id,
        suiteId: suite.id,
        identifier: "sample",
        title: "Sample",
        titlePath: ["Sample"],
        lastStatus: "FAILED",
        lastSeenAt: now,
      },
    });
    const row = await scoped.annotation.create({
      data: { projectId: project.id, testCaseId: test.id, body: "Note text remains on its own record" },
    });
    return { id: row.id, testCaseId: test.id, projectId: project.id, scoped };
  }
  return {
    recipient,
    own: await note(org.id, "primary"),
    sibling: await note(org.id, "sibling"),
    foreign: await note(external.id, "foreign"),
  };
}

it("[SC-ANN-014] keeps a single durable event per annotation/recipient and only persists IDs and dates", async () => {
  const { own, sibling, foreign, recipient } = await fixture("mention-retain");
  const data = { projectId: own.projectId, annotationId: own.id, recipientId: recipient.id, createdAt: now };
  const event = await own.scoped.annotationMentionEvent.create({ data });
  expect(typeof event.id).toBe("string");
  expect(event).toEqual({ ...data, id: event.id, domainReceivedAt: null });
  await expect(own.scoped.annotationMentionEvent.createMany({ data: [data], skipDuplicates: true })).resolves.toEqual({
    count: 0,
  });
  for (const outside of [sibling, foreign]) {
    await expect(outside.scoped.annotationMentionEvent.findFirst({ where: { id: event.id } })).resolves.toBeNull();
    await expect(
      outside.scoped.annotationMentionEvent.updateMany({ where: { id: event.id }, data: { domainReceivedAt: now } }),
    ).resolves.toEqual({ count: 0 });
    await expect(
      own.scoped.annotationMentionEvent.create({ data: { ...data, annotationId: outside.id } }),
    ).rejects.toMatchObject({ code: "P2003" });
  }
  await expect(
    own.scoped.annotationMentionEvent.create({ data: { ...data, projectId: sibling.projectId } }),
  ).rejects.toBeInstanceOf(TenantScopeError);
  await own.scoped.annotationMentionEvent.updateMany({ where: { id: event.id }, data: { domainReceivedAt: now } });
  await expect(own.scoped.annotationMentionEvent.findFirst({ where: { id: event.id } })).resolves.toMatchObject({
    id: event.id,
    domainReceivedAt: now,
  });
  await own.scoped.annotation.updateMany({ where: { id: own.id }, data: { deletedAt: now } });
  await expect(own.scoped.annotationMentionEvent.count()).resolves.toBe(1);
});

it("[SC-ANN-015] removes mention records after case purge or permanent recipient deletion", async () => {
  const { own, sibling, recipient } = await fixture("mention-purge");
  for (const note of [own, sibling]) {
    await note.scoped.annotationMentionEvent.create({
      data: { projectId: note.projectId, annotationId: note.id, recipientId: recipient.id },
    });
  }
  await own.scoped.testCase.deleteMany({ where: { id: own.testCaseId } });
  await expect(own.scoped.annotationMentionEvent.count()).resolves.toBe(0);
  await expect(sibling.scoped.annotationMentionEvent.count()).resolves.toBe(1);
  await database.db.user.delete({ where: { id: recipient.id } });
  await expect(sibling.scoped.annotationMentionEvent.count()).resolves.toBe(0);
  await expect(sibling.scoped.annotation.count()).resolves.toBe(1);
});

it("[SC-NOT-002] lists only undelivered mention events in live projects, oldest first, for redelivery", async () => {
  const { db } = database;
  const { own, sibling, foreign, recipient } = await fixture("mention-pending");
  const event = (note: typeof own, createdAt: Date) =>
    note.scoped.annotationMentionEvent.create({
      data: { projectId: note.projectId, annotationId: note.id, recipientId: recipient.id, createdAt },
    });
  const later = await event(own, new Date(now.getTime() + 60_000));
  const earlier = await event(sibling, now);
  const delivered = await event(foreign, now);
  await db.annotationMentionEvent.update({ where: { id: delivered.id }, data: { domainReceivedAt: now } });
  const mine = async () =>
    (await findPendingAnnotationMentionEvents(db)).filter(({ data }) =>
      [own.projectId, sibling.projectId, foreign.projectId].includes(data.projectId),
    );

  const pending = await mine();
  expect(pending.map(({ data }) => data.eventId)).toEqual([earlier.id, later.id]);
  expect(pending[0]?.name).toBe("annotation.mentioned");
  expect(pending[0]?.data.projectId).toBe(sibling.projectId);

  await db.project.update({ where: { id: sibling.projectId }, data: { deletedAt: now } });
  expect((await mine()).map(({ data }) => data.eventId)).toEqual([later.id]);
});
