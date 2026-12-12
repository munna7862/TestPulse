import type { PrismaClient } from "./client";

/** Notification types that can be emailed, by the unsubscribe category that covers them. */
export const NOTIFICATION_EMAIL_CATEGORIES = {
  "quarantine.created": "quarantine",
  "quarantine.closed": "quarantine",
  "quarantine.sla_warning": "quarantine",
  "quarantine.sla_escalated": "quarantine",
  "quarantine.overdue": "quarantine",
  "annotation.mentioned": "mentions",
} as const;

/**
 * High-volume types (P07-S03 task 4) that are never emailed one by one, so they are not in the table above: each
 * recipient gets one digest email an hour, under the `runs` unsubscribe category. Every type in the table, SLA
 * escalations included, is emailed on its own as soon as the sweep sees it.
 */
export const DIGEST_NOTIFICATION_TYPES = ["run.failed"] as const;

export type NotificationEmailCategory =
  (typeof NOTIFICATION_EMAIL_CATEGORIES)[keyof typeof NOTIFICATION_EMAIL_CATEGORIES];

export function notificationEmailCategory(type: string): NotificationEmailCategory | null {
  return Object.hasOwn(NOTIFICATION_EMAIL_CATEGORIES, type)
    ? NOTIFICATION_EMAIL_CATEGORIES[type as keyof typeof NOTIFICATION_EMAIL_CATEGORIES]
    : null;
}

/**
 * System worker discovery: recent notifications whose email is not yet handled, in live organizations. Older ones
 * are left alone, so turning email on never mails a backlog. The sender rechecks everything before sending.
 */
export async function findPendingNotificationEmails(db: PrismaClient, since: Date) {
  const rows = await db.notification.findMany({
    where: {
      emailHandledAt: null,
      createdAt: { gte: since },
      type: { in: Object.keys(NOTIFICATION_EMAIL_CATEGORIES) },
      org: { deletedAt: null },
    },
    select: { id: true, orgId: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 50,
  });
  return rows.map(({ id, orgId }) => ({
    name: "notification.email" as const,
    data: { notificationId: id, orgId },
  }));
}

/**
 * Everything the sender needs for one notification email, or null when it no longer exists in that organization.
 * `recipientIsMember` is false when the user left, or the organization was deleted, since the notification was written.
 */
export async function findNotificationEmail(db: PrismaClient, notificationId: string, orgId: string) {
  const row = await db.notification.findFirst({
    where: { id: notificationId, orgId },
    select: {
      id: true,
      userId: true,
      type: true,
      title: true,
      body: true,
      linkPath: true,
      readAt: true,
      emailHandledAt: true,
      user: { select: { email: true, name: true, deletedAt: true } },
      org: { select: { deletedAt: true } },
    },
  });
  if (!row) return null;
  const membership = await db.orgMember.findFirst({ where: { orgId, userId: row.userId }, select: { userId: true } });
  const { org, ...notification } = row;
  return { ...notification, recipientIsMember: membership !== null && org.deletedAt === null };
}

/** Marks the email handled once; false when another attempt already did. */
export async function markNotificationEmailHandled(db: PrismaClient, notificationId: string, now: Date) {
  const { count } = await db.notification.updateMany({
    where: { id: notificationId, emailHandledAt: null },
    data: { emailHandledAt: now },
  });
  return count === 1;
}

/**
 * System worker discovery for digests: each (organization, recipient) with unhandled digest notifications since
 * `since` whose oldest one was written at or before `dueBefore`, so a recipient gets at most one digest per interval.
 */
export async function findDueNotificationDigests(db: PrismaClient, since: Date, dueBefore: Date) {
  const groups = await db.notification.groupBy({
    by: ["orgId", "userId"],
    where: {
      emailHandledAt: null,
      createdAt: { gte: since },
      type: { in: [...DIGEST_NOTIFICATION_TYPES] },
      org: { deletedAt: null },
    },
    _min: { createdAt: true },
    having: { createdAt: { _min: { lte: dueBefore } } },
    orderBy: [{ orgId: "asc" }, { userId: "asc" }],
    take: 50,
  });
  return groups.map(({ orgId, userId }) => ({ orgId, userId }));
}

/**
 * Everything one digest email needs: the recipient and their unhandled digest notifications in `[since, upTo]`,
 * oldest first. `recipientIsMember` is false when the user left, or the organization was deleted.
 */
export async function findNotificationDigest(
  db: PrismaClient,
  scope: { orgId: string; userId: string },
  since: Date,
  upTo: Date,
) {
  const [user, membership, org, rows] = await Promise.all([
    db.user.findFirst({ where: { id: scope.userId }, select: { email: true, name: true, deletedAt: true } }),
    db.orgMember.findFirst({ where: { orgId: scope.orgId, userId: scope.userId }, select: { userId: true } }),
    db.organization.findFirst({ where: { id: scope.orgId }, select: { deletedAt: true } }),
    db.notification.findMany({
      where: {
        orgId: scope.orgId,
        userId: scope.userId,
        emailHandledAt: null,
        createdAt: { gte: since, lte: upTo },
        type: { in: [...DIGEST_NOTIFICATION_TYPES] },
      },
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        linkPath: true,
        readAt: true,
        createdAt: true,
        project: { select: { name: true } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 500,
    }),
  ]);
  if (!user) return null;
  return { user, rows, recipientIsMember: membership !== null && org !== null && org.deletedAt === null };
}

/** Marks several notifications' email handled; returns how many this call changed. */
export async function markNotificationEmailsHandled(db: PrismaClient, notificationIds: readonly string[], now: Date) {
  if (!notificationIds.length) return 0;
  const { count } = await db.notification.updateMany({
    where: { id: { in: [...notificationIds] }, emailHandledAt: null },
    data: { emailHandledAt: now },
  });
  return count;
}
