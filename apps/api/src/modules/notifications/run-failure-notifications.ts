import type { TenantTransaction } from "@testpulse/db";
import { createdNotificationSelect, type CreatedNotification } from "./notification-delivery";
import { applyNotificationPreferences } from "./notification-preference-routing";
import { clipNotificationText } from "./quarantine-notification-context";

const ADMIN_ROLES = ["OWNER", "ADMIN"] as const;

interface RunScope {
  orgId: string;
  projectId: string;
  runId: string;
}

/**
 * Default routing for `run.failed` (P07-S03 task 4): the organization's owners and admins. Runs in the caller's tenant
 * transaction with the event receipt; the `(userId, dedupeKey)` unique key keeps a retried job from notifying twice.
 * Its email never goes out on its own: the hourly digest collects it (see `sendNotificationDigests`).
 */
export async function notifyRunFailed(tx: TenantTransaction, scope: RunScope): Promise<CreatedNotification[]> {
  const run = await tx.testRun.findFirst({
    where: { id: scope.runId, projectId: scope.projectId },
    select: {
      runNumber: true,
      branch: true,
      failedCount: true,
      project: { select: { name: true, slug: true, org: { select: { slug: true } } } },
    },
  });
  if (!run) return [];
  const members = await tx.orgMember.findMany({
    where: { orgId: scope.orgId, role: { in: [...ADMIN_ROLES] } },
    select: { userId: true },
  });
  if (!members.length) return [];

  const failures = run.failedCount === 1 ? "1 failed test" : `${run.failedCount} failed tests`;
  const rows = await applyNotificationPreferences(
    tx,
    members.map(({ userId }) => ({
      orgId: scope.orgId,
      projectId: scope.projectId,
      userId,
      type: "run.failed",
      title: clipNotificationText(`Run #${run.runNumber} failed in ${run.project.name}`),
      body: clipNotificationText(`Run #${run.runNumber} on ${run.branch} in ${run.project.name} had ${failures}.`),
      linkPath: `/o/${run.project.org.slug}/p/${run.project.slug}/runs/${run.runNumber}`,
      dedupeKey: `${scope.runId}:run.failed`,
    })),
  );
  if (!rows.length) return [];
  return await tx.notification.createManyAndReturn({
    data: rows,
    skipDuplicates: true,
    select: createdNotificationSelect,
  });
}
