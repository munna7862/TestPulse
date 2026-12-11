import type { TenantTransaction } from "@testpulse/db";

/** Resolve only active memberships through the current workspace's scoped delegate. */
export async function resolveMentionRecipients(
  tx: TenantTransaction,
  candidates: readonly string[],
): Promise<string[]> {
  if (candidates.length === 0) return [];
  const memberships = await tx.orgMember.findMany({
    where: { userId: { in: [...candidates] }, user: { deletedAt: null }, org: { deletedAt: null } },
    select: { userId: true },
  });
  const active = new Set(memberships.map(({ userId }) => userId));
  return candidates.filter((id) => active.has(id));
}

/** The caller writes the annotation and its events in the same transaction. */
export async function recordAnnotationMentions(
  tx: TenantTransaction,
  projectId: string,
  annotationId: string,
  recipients: readonly string[],
): Promise<void> {
  if (recipients.length === 0) return;
  await tx.annotationMentionEvent.createMany({
    data: recipients.map((recipientId) => ({ projectId, annotationId, recipientId })),
    skipDuplicates: true,
  });
}
