import { expect, it } from "vitest";
import {
  findDueNotificationDigests,
  findNotificationDigest,
  markNotificationEmailsHandled,
} from "../src/notification-emails";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();
const now = new Date("2026-12-12T10:00:00.000Z");
const since = new Date(now.getTime() - 24 * 60 * 60_000);
const dueBefore = new Date(now.getTime() - 60 * 60_000);
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

it("[SC-NOT-007] finds recipients due a digest and reads their pending failures, then marks them handled", async () => {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Acme", slug: "digest-store" } });
  const gone = await db.organization.create({ data: { name: "Gone", slug: "digest-store-gone", deletedAt: now } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } });
  const due = await db.user.create({ data: { name: "Asha", email: "digest-due@example.test" } });
  const early = await db.user.create({ data: { name: "Bo", email: "digest-early@example.test" } });
  const leaver = await db.user.create({ data: { name: "Lee", email: "digest-leaver@example.test" } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: due.id, role: "OWNER" },
      { orgId: org.id, userId: early.id, role: "ADMIN" },
    ],
  });
  let n = 0;
  const notify = (orgId: string, userId: string, type: string, createdAt: Date) =>
    db.notification.create({
      data: {
        orgId,
        projectId: orgId === org.id ? project.id : null,
        userId,
        type,
        title: "T",
        body: `B${n}`,
        linkPath: "/",
        dedupeKey: `d${n++}`,
        createdAt,
      },
    });
  const first = await notify(org.id, due.id, "run.failed", ago(70));
  const second = await notify(org.id, due.id, "run.failed", ago(10));
  await notify(org.id, due.id, "run.failed", ago(25 * 60));
  await notify(org.id, due.id, "quarantine.sla_escalated", ago(90));
  await notify(org.id, early.id, "run.failed", ago(30));
  await notify(gone.id, due.id, "run.failed", ago(90));
  await notify(org.id, leaver.id, "run.failed", ago(65));

  const recipients = await findDueNotificationDigests(db, since, dueBefore);
  expect(recipients).toHaveLength(2);
  expect(recipients).toEqual(
    expect.arrayContaining([
      { orgId: org.id, userId: due.id },
      { orgId: org.id, userId: leaver.id },
    ]),
  );

  const digest = await findNotificationDigest(db, { orgId: org.id, userId: due.id }, since, now);
  expect(digest).toMatchObject({
    user: { email: "digest-due@example.test", name: "Asha", deletedAt: null },
    recipientIsMember: true,
  });
  expect(digest?.rows.map((row) => row.id)).toEqual([first.id, second.id]);
  expect(digest?.rows[0]).toMatchObject({ type: "run.failed", project: { name: "Web" }, readAt: null });
  await expect(findNotificationDigest(db, { orgId: org.id, userId: leaver.id }, since, now)).resolves.toMatchObject({
    recipientIsMember: false,
  });
  await expect(
    findNotificationDigest(db, { orgId: org.id, userId: "019b0000-0000-7000-8000-0000000000ff" }, since, now),
  ).resolves.toBeNull();

  await expect(markNotificationEmailsHandled(db, [], now)).resolves.toBe(0);
  await expect(markNotificationEmailsHandled(db, [first.id, second.id], now)).resolves.toBe(2);
  await expect(markNotificationEmailsHandled(db, [first.id, second.id], now)).resolves.toBe(0);
  await expect(findDueNotificationDigests(db, since, dueBefore)).resolves.toEqual([
    { orgId: org.id, userId: leaver.id },
  ]);
});
