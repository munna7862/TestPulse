import {
  createTenantDb,
  deleteReadNotificationsBefore,
  findPendingNotificationEmails,
  findUserNotifications,
} from "@testpulse/db";
import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { pushNotifications } from "../../src/modules/notifications/notification-delivery";
import { applyNotificationPreferences } from "../../src/modules/notifications/notification-preference-routing";

const database = useTestDatabase();
const now = new Date("2026-12-12T02:00:00.000Z");

async function prepare(slug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Acme", slug } });
  const alice = await db.user.create({ data: { name: "Alice", email: `${slug}-alice@example.test` } });
  const bob = await db.user.create({ data: { name: "Bob", email: `${slug}-bob@example.test` } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: alice.id, role: "MEMBER" },
      { orgId: org.id, userId: bob.id, role: "MEMBER" },
    ],
  });
  const project = await db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } });
  const other = await db.project.create({ data: { orgId: org.id, name: "Api", slug: "api" } });
  await db.notificationPreference.createMany({
    data: [
      { projectId: project.id, userId: alice.id, eventType: "quarantine.sla_warning", channels: ["IN_APP"] },
      { projectId: project.id, userId: alice.id, eventType: "quarantine.closed", channels: [] },
      { projectId: project.id, userId: alice.id, eventType: "annotation.mentioned", channels: ["EMAIL"] },
      // A choice in another project must not leak into this one.
      { projectId: other.id, userId: bob.id, eventType: "quarantine.sla_warning", channels: [] },
    ],
  });
  const row = (userId: string, type: string) => ({
    orgId: org.id,
    projectId: project.id,
    userId,
    type,
    title: `${type} title`,
    body: "Body",
    linkPath: "/o/acme/p/web",
    dedupeKey: `${slug}:${userId}:${type}`,
    createdAt: new Date(now.getTime() - 60_000),
  });
  const route = (rows: ReturnType<typeof row>[]) =>
    createTenantDb(db, { orgId: org.id, projectId: project.id }).$transaction((tx) =>
      applyNotificationPreferences(tx, rows, now),
    );
  return { db, org, alice, bob, project, row, route };
}

it("[SC-NOT-021] routes each recipient by their own choice for the type in that project, defaults otherwise", async () => {
  const { alice, bob, row, route } = await prepare("route-choice");
  const routed = await route([
    row(alice.id, "quarantine.sla_warning"),
    row(alice.id, "quarantine.closed"),
    row(alice.id, "annotation.mentioned"),
    row(alice.id, "quarantine.overdue"),
    row(bob.id, "quarantine.sla_warning"),
  ]);
  expect(routed.map((r) => [r.userId === alice.id ? "alice" : "bob", r.type, r.inApp, r.emailHandledAt])).toEqual([
    ["alice", "quarantine.sla_warning", true, now],
    ["alice", "annotation.mentioned", false, null],
    ["alice", "quarantine.overdue", true, null],
    ["bob", "quarantine.sla_warning", true, null],
  ]);
  expect(await route([])).toEqual([]);
});

it("[SC-NOT-021] keeps email-only rows out of the bell, its count and live push, but still emails them", async () => {
  const { db, org, alice, row, route } = await prepare("route-bell");
  const routed = await route([row(alice.id, "quarantine.sla_warning"), row(alice.id, "annotation.mentioned")]);
  await db.notification.createMany({ data: routed });

  const page = await findUserNotifications(db, { userId: alice.id, orgId: org.id, unreadOnly: false, limit: 20 });
  expect(page.rows.map((r) => r.type)).toEqual(["quarantine.sla_warning"]);
  expect(page.unreadCount).toBe(1);

  const pending = await findPendingNotificationEmails(db, new Date(now.getTime() - 3_600_000));
  const pendingTypes = await db.notification.findMany({
    where: { id: { in: pending.map((job) => job.data.notificationId) }, orgId: org.id },
    select: { type: true },
  });
  expect(pendingTypes.map((r) => r.type)).toEqual(["annotation.mentioned"]);

  const created = await db.notification.findMany({
    where: { orgId: org.id },
    select: {
      id: true,
      orgId: true,
      userId: true,
      type: true,
      title: true,
      linkPath: true,
      inApp: true,
      createdAt: true,
    },
    orderBy: { type: "asc" },
  });
  const pushed: string[] = [];
  const count = await pushNotifications(
    {
      emitNotificationNew: async (_userId, event) => {
        pushed.push(event.payload.type);
        return true;
      },
    },
    created,
  );
  expect(count).toBe(1);
  expect(pushed).toEqual(["quarantine.sla_warning"]);
});

it("[SC-NOT-021] cleans up email-only rows after the retention period like read ones", async () => {
  const { db, org, alice, row, route } = await prepare("route-cleanup");
  const routed = await route([row(alice.id, "annotation.mentioned"), row(alice.id, "quarantine.overdue")]);
  await db.notification.createMany({ data: routed });

  expect(await deleteReadNotificationsBefore(db, new Date(now.getTime() - 120_000), 100)).toBe(0);
  await deleteReadNotificationsBefore(db, now, 100);
  const left = await db.notification.findMany({ where: { orgId: org.id }, select: { type: true } });
  expect(left.map((r) => r.type)).toEqual(["quarantine.overdue"]);
});
