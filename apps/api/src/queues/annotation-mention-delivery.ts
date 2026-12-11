import { createTenantDb, findPendingAnnotationMentionEvents, type PrismaClient } from "@testpulse/db";
import { notifyAnnotationMention } from "../modules/notifications/annotation-mention-notifications";
import type { CreatedNotification } from "../modules/notifications/notification-delivery";
import type { JobData, QueueClient } from "./registry";

export async function receiveAnnotationMentionEvent(
  db: PrismaClient,
  data: JobData<"annotation.mentioned">,
  now: Date,
): Promise<CreatedNotification[]> {
  // Receipt and notification commit together, so a retry redoes both and a late duplicate does neither.
  return await createTenantDb(db, data).$transaction(async (tx) => {
    const { count } = await tx.annotationMentionEvent.updateMany({
      where: { id: data.eventId, domainReceivedAt: null },
      data: { domainReceivedAt: now },
    });
    return count ? await notifyAnnotationMention(tx, data) : [];
  });
}

export async function sweepAnnotationMentionEvents(
  db: PrismaClient,
  queue: Pick<QueueClient, "enqueue">,
): Promise<void> {
  const pending = await findPendingAnnotationMentionEvents(db);
  let failures = 0;
  for (const { name, data } of pending) {
    try {
      await queue.enqueue(name, data, { jobId: `${name}_${data.eventId}` });
    } catch {
      failures++;
    }
  }
  if (failures) throw new Error(`${failures} mention deliveries remain pending`);
}
