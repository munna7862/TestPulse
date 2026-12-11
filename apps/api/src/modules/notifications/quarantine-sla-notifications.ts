import type { TenantTransaction } from "@testpulse/db";
import { createdNotificationSelect, type CreatedNotification } from "./notification-delivery";
import { applyNotificationPreferences } from "./notification-preference-routing";
import { clipNotificationText, readQuarantineNotificationContext } from "./quarantine-notification-context";

export type QuarantineSlaNotificationType =
  "quarantine.sla_warning" | "quarantine.sla_escalated" | "quarantine.overdue";

interface QuarantineSlaScope {
  quarantineId: string;
  orgId: string;
  projectId: string;
}

const ADMIN_ROLES = ["OWNER", "ADMIN"] as const;

/** Default routing table (P07-S01 task 3) until notification preferences exist. */
const ROUTES = {
  "quarantine.sla_warning": {
    admins: false,
    title: "Quarantine due soon",
    body: (test: string, project: string) => `“${test}” in ${project} has used 80% of its SLA.`,
  },
  "quarantine.sla_escalated": {
    admins: true,
    title: "Quarantine SLA reached",
    body: (test: string, project: string) => `“${test}” in ${project} has reached its SLA due date and is escalated.`,
  },
  "quarantine.overdue": {
    admins: true,
    title: "Quarantine overdue",
    body: (test: string, project: string) => `“${test}” in ${project} is past twice its SLA.`,
  },
} as const satisfies Record<QuarantineSlaNotificationType, unknown>;

/**
 * Creates the in-app notifications for one SLA marker event inside the caller's tenant transaction. Recipients are
 * re-read as current org members, so a removed assignee or admin is never notified, and the
 * `(userId, dedupeKey)` unique key keeps a retried job from notifying anyone twice.
 */
export async function notifyQuarantineSla(
  tx: TenantTransaction,
  scope: QuarantineSlaScope,
  type: QuarantineSlaNotificationType,
): Promise<CreatedNotification[]> {
  const record = await readQuarantineNotificationContext(tx, scope);
  if (!record) return [];

  const route = ROUTES[type];
  const audience = [
    ...(record.assigneeId ? [{ userId: record.assigneeId }] : []),
    ...(route.admins ? [{ role: { in: [...ADMIN_ROLES] } }] : []),
  ];
  // An empty OR matches every member in Prisma, so an unassigned warning must stop here.
  if (!audience.length) return [];
  const members = await tx.orgMember.findMany({
    where: { orgId: scope.orgId, OR: audience },
    select: { userId: true },
  });
  const recipients = [...new Set(members.map((member) => member.userId))];
  if (!recipients.length) return [];

  const rows = await applyNotificationPreferences(
    tx,
    recipients.map((userId) => ({
      orgId: scope.orgId,
      projectId: scope.projectId,
      userId,
      type,
      title: route.title,
      body: clipNotificationText(route.body(record.testTitle, record.projectName)),
      linkPath: record.linkPath,
      dedupeKey: `${scope.quarantineId}:${type}`,
    })),
  );
  if (!rows.length) return [];
  return await tx.notification.createManyAndReturn({
    data: rows,
    skipDuplicates: true,
    select: createdNotificationSelect,
  });
}
