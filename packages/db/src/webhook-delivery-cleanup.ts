import type { PrismaClient } from "./client";

/**
 * Deletes webhook deliveries created before `before`, across every tenant (30-day delivery log, P07-S05 task 6).
 * A system maintenance job (ADR-006 layer 3), not a tenant read.
 */
export async function deleteWebhookDeliveriesBefore(db: PrismaClient, before: Date): Promise<number> {
  const { count } = await db.webhookDelivery.deleteMany({ where: { createdAt: { lt: before } } });
  return count;
}
