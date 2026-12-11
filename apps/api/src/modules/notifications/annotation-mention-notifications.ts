import type { TenantTransaction } from "@testpulse/db";
import { createdNotificationSelect, type CreatedNotification } from "./notification-delivery";
import { applyNotificationPreferences } from "./notification-preference-routing";
import { clipNotificationText } from "./quarantine-notification-context";

interface MentionScope {
  eventId: string;
  orgId: string;
  projectId: string;
}

/**
 * Default routing (P07-S01 task 3): a mention notifies the mentioned person, once per comment. The recipient is
 * rechecked as a current member, and a deleted comment notifies nobody. The text names who mentioned them and the
 * test, never the comment itself. Runs in the caller's tenant transaction with the delivery receipt.
 */
export async function notifyAnnotationMention(
  tx: TenantTransaction,
  scope: MentionScope,
): Promise<CreatedNotification[]> {
  const event = await tx.annotationMentionEvent.findFirst({
    where: { id: scope.eventId },
    select: { recipientId: true, annotationId: true },
  });
  if (!event) return [];
  const annotation = await tx.annotation.findFirst({
    where: { id: event.annotationId, deletedAt: null },
    select: {
      id: true,
      authorId: true,
      testCase: { select: { id: true, title: true } },
      project: {
        select: { name: true, slug: true, deletedAt: true, org: { select: { slug: true, deletedAt: true } } },
      },
    },
  });
  if (!annotation || annotation.project.deletedAt || annotation.project.org.deletedAt) return [];
  if (event.recipientId === annotation.authorId) return [];
  const member = await tx.orgMember.findFirst({
    where: { orgId: scope.orgId, userId: event.recipientId, user: { deletedAt: null } },
    select: { userId: true },
  });
  if (!member) return [];
  const author = annotation.authorId
    ? await tx.orgMember.findFirst({
        where: { orgId: scope.orgId, userId: annotation.authorId },
        select: { user: { select: { name: true } } },
      })
    : null;

  const who = author?.user.name?.trim() || "Someone";
  const rows = await applyNotificationPreferences(tx, [
    {
      orgId: scope.orgId,
      projectId: scope.projectId,
      userId: member.userId,
      type: "annotation.mentioned",
      title: clipNotificationText(`${who} mentioned you`),
      body: clipNotificationText(`On “${annotation.testCase.title}” in ${annotation.project.name}.`),
      linkPath: `/o/${annotation.project.org.slug}/p/${annotation.project.slug}/tests/${annotation.testCase.id}`,
      dedupeKey: `${annotation.id}:annotation.mentioned`,
    },
  ]);
  if (!rows.length) return [];
  return await tx.notification.createManyAndReturn({
    data: rows,
    skipDuplicates: true,
    select: createdNotificationSelect,
  });
}
