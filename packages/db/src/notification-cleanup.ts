import type { PrismaClient } from "./client";

/**
 * Deletes up to `batchSize` notifications that were read before `readBefore`, across every tenant, plus rows kept
 * only for email (bell off for that type, P07-S03) created before it. Unread bell notifications are never removed.
 * A system maintenance job (ADR-006 layer 3), not a tenant read.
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
      WHERE ("readAt" IS NOT NULL AND "readAt" < ${readBefore})
         OR ("inApp" = false AND "createdAt" < ${readBefore})
      ORDER BY "id"
      LIMIT ${batchSize}
    )
  `;
}
