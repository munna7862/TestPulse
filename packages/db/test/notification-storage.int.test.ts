import { expect, it } from "vitest";
import { createTenantDb } from "../src/tenant-client";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();
const now = new Date("2026-12-11T20:00:00.000Z");

async function fixture(name: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Alerts", slug: name } });
  const other = await db.organization.create({ data: { name: "Elsewhere", slug: name + "-other" } });
  const user = await db.user.create({ data: { name: "Recipient", email: name + "@example.test" } });
  const bystander = await db.user.create({ data: { name: "Bystander", email: name + "-b@example.test" } });
  const project = await db.project.create({ data: { orgId: org.id, slug: "alerts", name: "Alerts" } });
  const sibling = await db.project.create({ data: { orgId: org.id, slug: "sibling", name: "Sibling" } });
  const notification = (projectId: string | null, dedupeKey: string, userId = user.id) => ({
    orgId: org.id,
    projectId,
    userId,
    type: "quarantine.sla_warning",
    title: "Quarantine SLA warning",
    body: "A quarantine is close to its SLA due date.",
    linkPath: "/quarantines",
    dedupeKey,
  });
  return {
    user,
    bystander,
    project,
    sibling,
    notification,
    scoped: createTenantDb(db, { orgId: org.id }),
    foreign: createTenantDb(db, { orgId: other.id }),
  };
}

it("[SC-NOT-008] stores one notification per user and event, scoped to its organization", async () => {
  const { scoped, foreign, user, bystander, project, notification } = await fixture("notify-store");
  const created = await scoped.notification.create({ data: notification(project.id, "quarantine.sla_warning:q1") });
  expect(created).toMatchObject({ projectId: project.id, userId: user.id, readAt: null });
  await expect(
    scoped.notification.createMany({
      data: [
        notification(project.id, "quarantine.sla_warning:q1"),
        notification(project.id, "quarantine.sla_warning:q1", bystander.id),
      ],
      skipDuplicates: true,
    }),
  ).resolves.toEqual({ count: 1 });
  await expect(
    scoped.notification.create({ data: notification(project.id, "quarantine.sla_warning:q1") }),
  ).rejects.toMatchObject({ code: "P2002" });

  await expect(foreign.notification.findFirst({ where: { id: created.id } })).resolves.toBeNull();
  await expect(foreign.notification.updateMany({ where: { id: created.id }, data: { readAt: now } })).resolves.toEqual({
    count: 0,
  });
  await scoped.notification.updateMany({ where: { id: created.id, userId: user.id }, data: { readAt: now } });
  await expect(scoped.notification.findFirst({ where: { id: created.id } })).resolves.toMatchObject({ readAt: now });
  await expect(scoped.notification.count({ where: { userId: user.id, readAt: null } })).resolves.toBe(0);
});

it("[SC-NOT-009] removes notifications with their project, recipient or organization", async () => {
  const { db } = database;
  const { scoped, user, bystander, project, sibling, notification } = await fixture("notify-purge");
  await scoped.notification.createMany({
    data: [
      notification(project.id, "a"),
      notification(sibling.id, "b"),
      notification(null, "c"),
      notification(sibling.id, "d", bystander.id),
    ],
  });
  await db.project.delete({ where: { id: project.id } });
  await expect(scoped.notification.count()).resolves.toBe(3);
  await db.user.delete({ where: { id: bystander.id } });
  await expect(scoped.notification.count()).resolves.toBe(2);
  await expect(scoped.notification.count({ where: { userId: user.id } })).resolves.toBe(2);
  const org = await db.project.findUniqueOrThrow({ where: { id: sibling.id }, select: { orgId: true } });
  await db.organization.delete({ where: { id: org.orgId } });
  await expect(db.notification.count({ where: { userId: user.id } })).resolves.toBe(0);
});
