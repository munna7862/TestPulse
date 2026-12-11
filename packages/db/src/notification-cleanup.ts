import type { PrismaClient } from "./client";

/**
 * Deletes up to `batchSize` notifications that were read before `readBefore`, oldest first, across every tenant.
 * Unread notifications are never removed. A system maintenance job (ADR-006 layer 3), not a tenant read.
 */
export async function deleteReadNotificationsBefore(
  db: PrismaClient,
  readBefore: Date,
  batchSize: number,
): Promise<number> {
  return await db.$executeRaw`
    DELETE FROM "Notification"
    WHERE "id" IN (
      SELECT "id" FROM "Notification"
      WHERE "readAt" IS NOT NULL AND "readAt" < ${readBefore}
      ORDER BY "readAt", "id"
      LIMIT ${batchSize}
    )
  `;
}
