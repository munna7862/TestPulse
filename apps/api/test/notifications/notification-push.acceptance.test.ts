import { useTestDatabase } from "@testpulse/db/testing";
import { NotificationNewEventSchema } from "@testpulse/shared";
import { expect, it, vi } from "vitest";
import { openQuarantine } from "../../src/modules/quarantine/open-quarantine.service";
import { processors, type ProcessorDeps } from "../../src/queues/processors";
import { applyQuarantineSlaMarkers } from "../../src/queues/quarantine-sla";
import { RealtimePublisher } from "../../src/realtime/publisher";

const database = useTestDatabase();
const openedAt = new Date("2026-12-01T00:00:00Z");
const after = (days: number) => new Date(openedAt.getTime() + days * 86_400_000);

it("[SC-NOT-015] sends notification:new only to the recipient's room with the title and link", async () => {
  const publish = vi.fn<(channel: string, packet: Buffer) => Promise<number>>().mockResolvedValue(1);
  const publisher = new RealtimePublisher({ publish });
  const userId = "01950000-0000-7000-8000-000000000040";
  const orgId = "01950000-0000-7000-8000-000000000020";
  const payload = {
    notificationId: "01950000-0000-7000-8000-000000000050",
    type: "quarantine.overdue",
    title: "Quarantine overdue",
    linkPath: "/o/acme/p/web/quarantines/q",
  };
  await publisher.emitNotificationNew(userId, { orgId, occurredAt: openedAt.toISOString(), payload });
  expect(publish).toHaveBeenCalledExactlyOnceWith(`socket.io#/#user:${userId}#`, expect.any(Buffer));
  // A body that reached the publisher by mistake is refused before anything is sent.
  const leaky = { ...payload, body: "Hidden" } as typeof payload;
  await expect(
    publisher.emitNotificationNew(userId, { orgId, occurredAt: openedAt.toISOString(), payload: leaky }),
  ).rejects.toThrow();
  expect(publish).toHaveBeenCalledOnce();
});

it("[SC-NOT-015] pushes each new notification once after it commits, and a failed push loses no row", async () => {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Push", slug: "not-push" } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Checkout", slug: "checkout", slaDays: 10 } });
  const person = async (name: string, role: "ADMIN" | "MEMBER") => {
    const user = await db.user.create({ data: { email: `not-push-${name}@example.test`, name } });
    await db.orgMember.create({ data: { orgId: org.id, userId: user.id, role } });
    return user.id;
  };
  const admin = await person("admin", "ADMIN");
  const member = await person("member", "MEMBER");
  const suite = await db.testSuite.create({ data: { projectId: project.id, filePath: "pay.spec.ts", name: "Pay" } });
  const testCase = await db.testCase.create({
    data: {
      projectId: project.id,
      suiteId: suite.id,
      identifier: "pay",
      title: "pays",
      titlePath: ["pays"],
      lastStatus: "FAILED",
      lastSeenAt: openedAt,
    },
  });
  const ctx = { orgId: org.id, projectId: project.id, userId: admin };
  const record = await openQuarantine(db, ctx, testCase.id, { reason: "Hidden", assigneeId: member }, openedAt);
  await applyQuarantineSlaMarkers(db, after(10));

  const emitNotificationNew = vi.fn<RealtimePublisher["emitNotificationNew"]>().mockResolvedValue(true);
  const deps = (now: Date): ProcessorDeps => ({
    db,
    redis: { set: vi.fn(), get: vi.fn(), del: vi.fn() },
    now: () => now,
    realtime: { emitFlakyStateChange: vi.fn(), emitNotificationNew },
  });
  const job = { orgId: org.id, projectId: project.id, quarantineId: record.id };
  emitNotificationNew.mockRejectedValueOnce(new Error("Redis unavailable"));
  await processors["quarantine.sla_escalated"](job, deps(after(10)));
  await processors["quarantine.sla_escalated"](job, deps(after(11)));

  expect(emitNotificationNew).toHaveBeenCalledTimes(2);
  const recipients = emitNotificationNew.mock.calls.map(([userId]) => userId).sort();
  expect(recipients).toEqual([admin, member].sort());
  for (const [, input] of emitNotificationNew.mock.calls) {
    expect(input).toMatchObject({
      orgId: org.id,
      payload: {
        type: "quarantine.sla_escalated",
        title: "Quarantine SLA reached",
        linkPath: expect.stringContaining(record.id) as string,
      },
    });
    expect(JSON.stringify(input)).not.toContain("Hidden");
    expect(NotificationNewEventSchema.shape.payload.safeParse(input.payload).success).toBe(true);
  }
  expect(await db.notification.count({ where: { orgId: org.id } })).toBe(2);
});
