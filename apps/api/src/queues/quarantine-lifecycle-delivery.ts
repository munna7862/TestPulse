import { createTenantDb, findPendingQuarantineLifecycleEvents, type PrismaClient } from "@testpulse/db";
import type { JobData, QueueClient } from "./registry";

type QuarantineJobName = "quarantine.created" | "quarantine.closed";

export async function receiveQuarantineLifecycleEvent(
  db: PrismaClient,
  data: JobData<QuarantineJobName>,
  name: QuarantineJobName,
  now: Date,
): Promise<void> {
  await createTenantDb(db, data).quarantineTransition.updateMany({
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
