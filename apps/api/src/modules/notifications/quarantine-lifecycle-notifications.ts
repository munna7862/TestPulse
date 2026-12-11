import type { TenantTransaction } from "@testpulse/db";
import { createdNotificationSelect, type CreatedNotification } from "./notification-delivery";
import { applyNotificationPreferences } from "./notification-preference-routing";
import { clipNotificationText, readQuarantineNotificationContext } from "./quarantine-notification-context";

export type QuarantineLifecycleNotificationType = "quarantine.created" | "quarantine.closed";

interface LifecycleScope {
  eventId: string;
  orgId: string;
  projectId: string;
}

const CLOSED_WORDS = { RESOLVED: "resolved", DISMISSED: "dismissed" } as const;

/**
 * Default routing (P07-S01 task 3): a quarantine opened or closed notifies its assignee, unless the assignee made
 * the change themselves or has left the org. Runs in the caller's tenant transaction with the delivery receipt.
 */
export async function notifyQuarantineLifecycle(
  tx: TenantTransaction,
  scope: LifecycleScope,
  type: QuarantineLifecycleNotificationType,
): Promise<CreatedNotification[]> {
  const transition = await tx.quarantineTransition.findFirst({
    where: { id: scope.eventId, projectId: scope.projectId },
    select: { quarantineId: true, actorUserId: true, toStatus: true },
  });
  if (!transition) return [];
  const context = await readQuarantineNotificationContext(tx, {
    projectId: scope.projectId,
    quarantineId: transition.quarantineId,
  });
  if (!context?.assigneeId || context.assigneeId === transition.actorUserId) return [];
  const member = await tx.orgMember.findFirst({
    where: { orgId: scope.orgId, userId: context.assigneeId },
    select: { userId: true },
  });
  if (!member) return [];

  const test = `“${context.testTitle}” in ${context.projectName}`;
  const closed =
    transition.toStatus === "RESOLVED" || transition.toStatus === "DISMISSED"
      ? CLOSED_WORDS[transition.toStatus]
      : "closed";
  const { title, body } =
    type === "quarantine.created"
      ? { title: "Quarantine assigned to you", body: `${test} was quarantined and assigned to you.` }
      : { title: `Quarantine ${closed}`, body: `${test} was ${closed}.` };
  const rows = await applyNotificationPreferences(tx, [
    {
      orgId: scope.orgId,
      projectId: scope.projectId,
      userId: member.userId,
      type,
      title,
      body: clipNotificationText(body),
      linkPath: context.linkPath,
      dedupeKey: `${scope.eventId}:${type}`,
    },
  ]);
  if (!rows.length) return [];
  return await tx.notification.createManyAndReturn({
    data: rows,
    skipDuplicates: true,
    select: createdNotificationSelect,
  });
}
