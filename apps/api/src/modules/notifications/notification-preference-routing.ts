import type { TenantTransaction } from "@testpulse/db";
import { DEFAULT_NOTIFICATION_CHANNELS, type NotificationChannel } from "@testpulse/shared";

interface RoutedRow {
  projectId: string;
  userId: string;
  type: string;
}

/**
 * Applies each recipient's channel choices (P07-S03 task 3) to the rows a router is about to write. A recipient with
 * both channels off gets no row. With the bell off the row is kept for email only (`inApp: false`); with email off
 * the email is marked handled at once, so the email sweep never picks it up. No choice means the defaults. Security
 * email does not go through notifications, so preferences never touch it.
 */
export async function applyNotificationPreferences<T extends RoutedRow>(
  tx: TenantTransaction,
  rows: readonly T[],
  now: Date = new Date(),
): Promise<Array<T & { inApp: boolean; emailHandledAt: Date | null }>> {
  if (!rows.length) return [];
  const chosen = await tx.notificationPreference.findMany({
    where: {
      projectId: { in: [...new Set(rows.map((row) => row.projectId))] },
      userId: { in: [...new Set(rows.map((row) => row.userId))] },
      eventType: { in: [...new Set(rows.map((row) => row.type))] },
    },
    select: { projectId: true, userId: true, eventType: true, channels: true },
  });
  const key = (projectId: string, userId: string, type: string) => `${projectId}\u0000${userId}\u0000${type}`;
  const channelsFor = new Map<string, readonly NotificationChannel[]>(
    chosen.map((row) => [key(row.projectId, row.userId, row.eventType), row.channels]),
  );
  return rows.flatMap((row) => {
    const channels = channelsFor.get(key(row.projectId, row.userId, row.type)) ?? DEFAULT_NOTIFICATION_CHANNELS;
    const inApp = channels.includes("IN_APP");
    const email = channels.includes("EMAIL");
    if (!inApp && !email) return [];
    return [{ ...row, inApp, emailHandledAt: email ? null : now }];
  });
}
