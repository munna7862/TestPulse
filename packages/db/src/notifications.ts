import type { PrismaClient } from "./client";
import type { Prisma } from "./generated/prisma/client";

/**
 * The tenant boundary for a user's own notifications: rows addressed to them, in a live organization where they are
 * still a member. A removed member keeps no access to an organization's notifications (schema doc note 2).
 */
export function userNotificationScope(userId: string, orgId?: string): Prisma.NotificationWhereInput {
  return {
    userId,
    // Rows kept only for email (the bell is off for that type) never reach the bell, its count or mark-read.
    inApp: true,
    ...(orgId ? { orgId } : {}),
    org: { deletedAt: null, members: { some: { userId } } },
  };
}

export interface UserNotificationPage {
  userId: string;
  orgId?: string;
  unreadOnly: boolean;
  limit: number;
  after?: { createdAt: Date; id: string };
}

export async function findUserNotifications(db: PrismaClient, page: UserNotificationPage) {
  const scope = userNotificationScope(page.userId, page.orgId);
  const [rows, unreadCount] = await db.$transaction([
    db.notification.findMany({
      where: {
        AND: [
          scope,
          page.unreadOnly ? { readAt: null } : {},
          page.after
            ? {
                OR: [
                  { createdAt: { lt: page.after.createdAt } },
                  { createdAt: page.after.createdAt, id: { lt: page.after.id } },
                ],
              }
            : {},
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: page.limit + 1,
    }),
    db.notification.count({ where: { AND: [scope, { readAt: null }] } }),
  ]);
  return { rows: rows.slice(0, page.limit), hasMore: rows.length > page.limit, unreadCount };
}

/** Marks the user's own unread notifications read; ids outside their scope are ignored, never revealed. */
export async function markUserNotificationsRead(
  db: PrismaClient,
  userId: string,
  filter: { ids?: string[]; orgId?: string },
  now: Date,
): Promise<number> {
  const { count } = await db.notification.updateMany({
    where: {
      AND: [
        userNotificationScope(userId, filter.orgId),
        { readAt: null },
        filter.ids ? { id: { in: filter.ids } } : {},
      ],
    },
    data: { readAt: now },
  });
  return count;
}
