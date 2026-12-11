import type { TenantTransaction } from "@testpulse/db";
import { DEFAULT_NOTIFICATION_CHANNELS, type NotificationChannel } from "@testpulse/shared";

interface RoutedRow {
  projectId: string;
  userId: string;
  type: string;
}

/**
 * Applies each recipient's channel choices (P07-S03 task 3) to the rows a router is about to write: their own choice
 * for the type in that project, else the project's default (task 5), else the built-in default. A recipient with
 * both channels off gets no row. With the bell off the row is kept for email only (`inApp: false`); with email off
 * the email is marked handled at once, so the email sweep never picks it up. Security
 * email does not go through notifications, so preferences never touch it.
 */
export async function applyNotificationPreferences<T extends RoutedRow>(
  tx: TenantTransaction,
  rows: readonly T[],
  now: Date = new Date(),
): Promise<Array<T & { inApp: boolean; emailHandledAt: Date | null }>> {
  if (!rows.length) return [];
  const projectIds = [...new Set(rows.map((row) => row.projectId))];
  const eventTypes = [...new Set(rows.map((row) => row.type))];
  const [chosen, projectDefaults] = await Promise.all([
    tx.notificationPreference.findMany({
      where: {
        projectId: { in: projectIds },
        userId: { in: [...new Set(rows.map((row) => row.userId))] },
        eventType: { in: eventTypes },
      },
      select: { projectId: true, userId: true, eventType: true, channels: true },
    }),
    tx.projectNotificationDefault.findMany({
      where: { projectId: { in: projectIds }, eventType: { in: eventTypes } },
      select: { projectId: true, eventType: true, channels: true },
    }),
  ]);
  const key = (projectId: string, userId: string, type: string) => `${projectId}\u0000${userId}\u0000${type}`;
  const channelsFor = new Map<string, readonly NotificationChannel[]>(
    chosen.map((row) => [key(row.projectId, row.userId, row.eventType), row.channels]),
  );
  const defaultFor = new Map<string, readonly NotificationChannel[]>(
    projectDefaults.map((row) => [key(row.projectId, "", row.eventType), row.channels]),
  );
  return rows.flatMap((row) => {
    const channels =
      channelsFor.get(key(row.projectId, row.userId, row.type)) ??
      defaultFor.get(key(row.projectId, "", row.type)) ??
      DEFAULT_NOTIFICATION_CHANNELS;
    const inApp = channels.includes("IN_APP");
    const email = channels.includes("EMAIL");
    if (!inApp && !email) return [];
    return [{ ...row, inApp, emailHandledAt: email ? null : now }];
  });
}
