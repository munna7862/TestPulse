import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it, vi } from "vitest";
import { processors, type ProcessorDeps } from "../../src/queues/processors";

const database = useTestDatabase();
const now = new Date("2026-12-11T03:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);

function deps(): ProcessorDeps {
  return { db: database.db, redis: { set: vi.fn(), get: vi.fn(), del: vi.fn() }, now: () => now };
}

it("[SC-NOT-014] deletes read notifications older than 90 days and keeps unread or recent ones", async () => {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Cleanup", slug: "not-cleanup" } });
  const user = await db.user.create({ data: { email: "not-cleanup@example.test", name: "Reader" } });
  await db.orgMember.create({ data: { orgId: org.id, userId: user.id, role: "MEMBER" } });
  const add = async (key: string, createdAt: Date, readAt: Date | null) =>
    (
      await db.notification.create({
        data: {
          orgId: org.id,
          userId: user.id,
          type: "quarantine.sla_warning",
          title: key,
          body: key,
          linkPath: "/",
          dedupeKey: `cleanup-${key}`,
          createdAt,
          readAt,
        },
      })
    ).title;
  await add("old-read", daysAgo(200), daysAgo(120));
  await add("just-past", daysAgo(100), new Date(daysAgo(90).getTime() - 1));
  const kept = [
    await add("old-unread", daysAgo(200), null),
    await add("read-at-limit", daysAgo(100), daysAgo(90)),
    await add("recent-read", daysAgo(10), daysAgo(5)),
  ];

  await processors["system.notification-cleanup"]({}, deps());
  await processors["system.notification-cleanup"]({}, deps());
  const left = await db.notification.findMany({ where: { userId: user.id }, select: { title: true } });
  expect(left.map((row) => row.title).sort()).toEqual([...kept].sort());
});
