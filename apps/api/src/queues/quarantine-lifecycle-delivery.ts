import { createTenantDb, findPendingQuarantineLifecycleEvents, type PrismaClient } from "@testpulse/db";
import type { CreatedNotification } from "../modules/notifications/notification-delivery";
import { recordQuarantineWebhookEvent } from "../modules/webhooks/webhook-events";
import { notifyQuarantineLifecycle } from "../modules/notifications/quarantine-lifecycle-notifications";
import type { JobData, QueueClient } from "./registry";

type QuarantineJobName = "quarantine.created" | "quarantine.closed";

export async function receiveQuarantineLifecycleEvent(
  db: PrismaClient,
  data: JobData<QuarantineJobName>,
  name: QuarantineJobName,
  now: Date,
): Promise<CreatedNotification[]> {
  // Receipt and notification commit together, so a retry redoes both and a late duplicate does neither.
  return await createTenantDb(db, data).$transaction(async (tx) => {
    const { count } = await tx.quarantineTransition.updateMany({
      where: {
        id: data.eventId,
        project: { orgId: data.orgId, deletedAt: null, org: { deletedAt: null } },
        domainReceivedAt: null,
        ...(name === "quarantine.created"
          ? { fromStatus: null, toStatus: "ACTIVE" }
          : { fromStatus: { in: ["ACTIVE", "INVESTIGATING"] }, toStatus: { in: ["RESOLVED", "DISMISSED"] } }),
      },
      data: { domainReceivedAt: now },
    });
    if (!count) return [];
    const transition = await tx.quarantineTransition.findFirst({
      where: { id: data.eventId },
      select: { quarantineId: true },
    });
    if (transition) await recordQuarantineWebhookEvent(tx, name, transition.quarantineId, data.eventId, now);
    return await notifyQuarantineLifecycle(tx, data, name);
  });
}

export async function sweepQuarantineLifecycleEvents(
  db: PrismaClient,
  queue: Pick<QueueClient, "enqueue">,
): Promise<void> {
  const pending = await findPendingQuarantineLifecycleEvents(db);
  let failures = 0;
  for (const { name, data } of pending) {
    try {
      await queue.enqueue(name, data, { jobId: `${name}_${data.eventId}` });
    } catch {
      failures++;
    }
  }
  if (failures) throw new Error(`${failures} quarantine lifecycle deliveries remain pending`);
}
