import type { RealtimePublisher } from "../../realtime/publisher";

/** Columns a router returns for each notification it wrote, so the worker can push it after commit. */
export const createdNotificationSelect = {
  id: true,
  orgId: true,
  userId: true,
  type: true,
  title: true,
  linkPath: true,
  inApp: true,
  createdAt: true,
} as const;

export interface CreatedNotification {
  id: string;
  orgId: string;
  userId: string;
  type: string;
  title: string;
  linkPath: string;
  inApp: boolean;
  createdAt: Date;
}

/**
 * Pushes `notification:new` to each recipient's own room after the rows commit. Best effort: the row is the
 * source of truth and the bell refreshes from REST, so a failed push is reported, never retried as a new row.
 */
export async function pushNotifications(
  realtime: Pick<RealtimePublisher, "emitNotificationNew"> | undefined,
  created: readonly CreatedNotification[],
  onError: (error: unknown) => void = () => undefined,
): Promise<number> {
  if (!realtime) return 0;
  let pushed = 0;
  for (const row of created) {
    // The recipient turned the bell off for this type; the row exists only for its email.
    if (!row.inApp) continue;
    try {
      await realtime.emitNotificationNew(row.userId, {
        orgId: row.orgId,
        occurredAt: row.createdAt.toISOString(),
        payload: { notificationId: row.id, type: row.type, title: row.title, linkPath: row.linkPath },
      });
      pushed++;
    } catch (error) {
      onError(error);
    }
  }
  return pushed;
}
