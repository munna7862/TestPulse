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
