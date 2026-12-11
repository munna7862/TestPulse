import { findPendingAnnotationMentionEvents } from "@testpulse/db";
import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it, vi } from "vitest";
import { createAnnotation } from "../../src/modules/annotations/annotation-create.service";
import { processors, type ProcessorDeps } from "../../src/queues/processors";

const database = useTestDatabase();
const now = new Date("2026-12-11T06:00:00Z");

function deps(emitNotificationNew = vi.fn()): ProcessorDeps {
  return {
    db: database.db,
    redis: { set: vi.fn(), get: vi.fn(), del: vi.fn() },
    now: () => now,
    realtime: { emitFlakyStateChange: vi.fn(), emitNotificationNew },
  };
}

async function prepare(slug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Checkout", slug: "checkout" } });
  const person = async (name: string) => {
    const user = await db.user.create({ data: { email: `${slug}-${name}@example.test`, name } });
    await db.orgMember.create({ data: { orgId: org.id, userId: user.id, role: "MEMBER" } });
    return user.id;
  };
  const author = await person("Asha");
  const reader = await person("Ravi");
  const leaver = await person("Lena");
  const suite = await db.testSuite.create({ data: { projectId: project.id, filePath: "pay.spec.ts", name: "Pay" } });
  const testCase = await db.testCase.create({
    data: {
      projectId: project.id,
      suiteId: suite.id,
      identifier: "pays",
      title: "pays with a saved card",
      titlePath: ["pays with a saved card"],
      lastStatus: "FAILED",
      lastSeenAt: now,
    },
  });
  const scope = { orgId: org.id, projectId: project.id };
  const comment = (body: string, mentionUserIds: string[]) =>
    createAnnotation(db, { ...scope, userId: author }, testCase.id, { body, mentionUserIds });
  const pending = async () =>
    (await findPendingAnnotationMentionEvents(db)).filter(({ data }) => data.projectId === project.id);
  const deliverAll = async (push = vi.fn()) => {
    for (const { name, data } of await pending()) await processors[name](data, deps(push));
    return push;
  };
  const inbox = (userId: string) =>
    db.notification.findMany({
      where: { userId },
      select: { orgId: true, type: true, title: true, body: true, linkPath: true },
    });
  return { db, org, project, testCase, scope, author, reader, leaver, comment, pending, deliverAll, inbox };
}

it("[SC-NOT-001] a mention notifies the mentioned member with who and where, never the comment text", async () => {
  const t = await prepare("mention-route");
  await t.comment("Private detail about the card vault", [t.reader]);

  const push = await t.deliverAll();

  expect(await t.inbox(t.reader)).toEqual([
    {
      orgId: t.org.id,
      type: "annotation.mentioned",
      title: "Asha mentioned you",
      body: "On “pays with a saved card” in Checkout.",
      linkPath: `/o/mention-route/p/checkout/tests/${t.testCase.id}`,
    },
  ]);
  expect(JSON.stringify(await t.inbox(t.reader))).not.toContain("card vault");
  expect(await t.inbox(t.author)).toEqual([]);
  expect(push).toHaveBeenCalledWith(t.reader, expect.objectContaining({ orgId: t.org.id }));
  expect(await t.pending()).toEqual([]);
});

it("[SC-NOT-002] a redelivered mention adds nothing, and a member who left or a deleted comment notifies nobody", async () => {
  const t = await prepare("mention-dedupe");
  await t.comment("First", [t.reader, t.leaver]);
  const events = await t.pending();
  await t.db.orgMember.deleteMany({ where: { orgId: t.org.id, userId: t.leaver } });

  for (const { name, data } of events) await processors[name](data, deps());
  await t.db.annotationMentionEvent.updateMany({
    where: { projectId: t.project.id },
    data: { domainReceivedAt: null },
  });
  for (const { name, data } of events) await processors[name](data, deps());

  expect(await t.inbox(t.reader)).toHaveLength(1);
  expect(await t.inbox(t.leaver)).toEqual([]);

  const removed = await t.comment("Second", [t.reader]);
  await t.db.annotation.update({ where: { id: removed.record.id }, data: { deletedAt: now } });
  await t.deliverAll();
  expect(await t.inbox(t.reader)).toHaveLength(1);
  expect(await t.pending()).toEqual([]);
});
