import { deleteReadNotificationsBefore, type PrismaClient } from "@testpulse/db";

export const NOTIFICATION_RETENTION_DAYS = 90;
const DAY_MS = 86_400_000;
const BATCH_SIZE = 1_000;
const MAX_BATCHES = 50;

/** Daily cleanup (P07-S01 task 8): read notifications older than 90 days go; unread ones always stay. */
export async function cleanUpReadNotifications(db: PrismaClient, now: Date): Promise<number> {
  const readBefore = new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * DAY_MS);
  let deleted = 0;
  // Bounded batches keep each statement short; a backlog larger than this finishes on the next day's run.
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const count = await deleteReadNotificationsBefore(db, readBefore, BATCH_SIZE);
    deleted += count;
    if (count < BATCH_SIZE) break;
  }
  return deleted;
}
