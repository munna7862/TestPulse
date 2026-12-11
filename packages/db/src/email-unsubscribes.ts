import type { PrismaClient } from "./client";

/**
 * Records that a user no longer wants one category of notification email. Idempotent; a user who no longer exists
 * is ignored, so an old link never reveals whether the account is still there.
 */
export async function unsubscribeFromEmail(db: PrismaClient, userId: string, category: string): Promise<void> {
  const user = await db.user.findFirst({ where: { id: userId }, select: { id: true } });
  if (!user) return;
  await db.emailUnsubscribe.createMany({ data: [{ userId, category }], skipDuplicates: true });
}

/** Whether the user has unsubscribed from this category of notification email. */
export async function isUnsubscribedFromEmail(db: PrismaClient, userId: string, category: string): Promise<boolean> {
  const row = await db.emailUnsubscribe.findFirst({ where: { userId, category }, select: { userId: true } });
  return row !== null;
}
