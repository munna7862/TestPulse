import { expect, it } from "vitest";
import {
  findNotificationEmail,
  findPendingNotificationEmails,
  markNotificationEmailHandled,
  notificationEmailCategory,
} from "../src/notification-emails";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();
const now = new Date("2026-12-12T01:00:00.000Z");
const since = new Date(now.getTime() - 24 * 60 * 60_000);

it("[SC-NOT-019] finds recent unhandled email notifications in live orgs and marks each handled once", async () => {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Acme", slug: "email-store" } });
  const gone = await db.organization.create({ data: { name: "Gone", slug: "email-store-gone", deletedAt: now } });
  const user = await db.user.create({ data: { name: "Asha", email: "email-store@example.test" } });
  const outsider = await db.user.create({ data: { name: "Out", email: "email-store-out@example.test" } });
  await db.orgMember.create({ data: { orgId: org.id, userId: user.id, role: "MEMBER" } });
  let n = 0;
  const notify = (orgId: string, type: string, createdAt: Date, userId = user.id) =>
    db.notification.create({
      data: { orgId, userId, type, title: "T", body: "B", linkPath: "/", dedupeKey: `k${n++}`, createdAt },
    });
  const recent = await notify(org.id, "annotation.mentioned", new Date(now.getTime() - 1_000));
  await notify(org.id, "quarantine.overdue", new Date(since.getTime() - 1_000));
  await notify(org.id, "run.failed", now);
  await notify(gone.id, "quarantine.created", now);
  const stranger = await notify(org.id, "quarantine.closed", now, outsider.id);

  const pending = await findPendingNotificationEmails(db, since);
  expect(pending).toEqual([
    { name: "notification.email", data: { notificationId: recent.id, orgId: org.id } },
    { name: "notification.email", data: { notificationId: stranger.id, orgId: org.id } },
  ]);

  await expect(findNotificationEmail(db, recent.id, org.id)).resolves.toMatchObject({
    type: "annotation.mentioned",
    user: { email: "email-store@example.test", name: "Asha", deletedAt: null },
    recipientIsMember: true,
  });
  await expect(findNotificationEmail(db, stranger.id, org.id)).resolves.toMatchObject({ recipientIsMember: false });
  await expect(findNotificationEmail(db, recent.id, gone.id)).resolves.toBeNull();

  await expect(markNotificationEmailHandled(db, recent.id, now)).resolves.toBe(true);
  await expect(markNotificationEmailHandled(db, recent.id, now)).resolves.toBe(false);
  expect((await findPendingNotificationEmails(db, since)).map((job) => job.data.notificationId)).toEqual([stranger.id]);

  expect(notificationEmailCategory("quarantine.sla_escalated")).toBe("quarantine");
  expect(notificationEmailCategory("annotation.mentioned")).toBe("mentions");
  expect(notificationEmailCategory("run.failed")).toBeNull();
  expect(notificationEmailCategory("toString")).toBeNull();
});
