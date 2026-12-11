import { createTenantDb, findPendingFlakyStateChanges, type PrismaClient } from "@testpulse/db";
import { recordWebhookEvent } from "../modules/webhooks/webhook-events";
import type { RealtimePublisher } from "../realtime/publisher";
import type { JobData, QueueClient } from "./registry";

type EventJob = JobData<"test.flaky_detected">;
type Enqueue = Pick<QueueClient, "enqueue">;
type Publish = Pick<RealtimePublisher, "emitFlakyStateChange">;

const eventWhere = ({ eventId, orgId }: EventJob) => ({
  id: eventId,
  project: { orgId, deletedAt: null, org: { deletedAt: null } },
});

export async function receiveFlakyStateChange(db: PrismaClient, data: EventJob, now: Date): Promise<void> {
  await createTenantDb(db, data).$transaction(async (tx) => {
    const { count } = await tx.flakyStateChange.updateMany({
      where: { ...eventWhere(data), domainReceivedAt: null },
      data: { domainReceivedAt: now },
    });
    if (!count) return;
    const row = await tx.flakyStateChange.findFirst({
      where: { id: data.eventId },
      select: {
        id: true,
        previousState: true,
        flakyState: true,
        flakyScore: true,
        occurredAt: true,
        testCase: { select: { id: true, title: true, titlePath: true } },
      },
    });
    // Webhooks hear about tests becoming suspected or flaky, not about recoveries.
    if (!row || row.flakyState === "STABLE") return;
    await recordWebhookEvent(tx, {
      projectId: data.projectId,
      type: "test.flaky_detected",
      sourceId: row.id,
      occurredAt: row.occurredAt,
      data: {
        testCaseId: row.testCase.id,
        testTitle: row.testCase.title,
        titlePath: row.testCase.titlePath,
        previousState: row.previousState,
        flakyState: row.flakyState,
        flakyScore: row.flakyScore,
      },
    });
  });
}

export async function publishFlakyStateChange(
  db: PrismaClient,
  publisher: Publish,
  data: EventJob,
  now: () => Date,
): Promise<void> {
  const tenant = createTenantDb(db, data);
  const where = { ...eventWhere(data), realtimePublishedAt: null };
  const row = await tenant.flakyStateChange.findFirst({ where });
  if (!row) return;
  const published = await publisher.emitFlakyStateChange({
    ...data,
    type: "testcase:flaky-changed",
    version: 1,
    occurredAt: row.occurredAt.toISOString(),
    payload: { testCaseId: row.testCaseId, flakyState: row.flakyState, flakyScore: row.flakyScore },
  });
  if (published) {
    await tenant.flakyStateChange.updateMany({ where, data: { realtimePublishedAt: now() } });
  }
}

async function dispatchFlakyStateChange(db: PrismaClient, queue: Enqueue, data: EventJob): Promise<void> {
  const row = await createTenantDb(db, data).flakyStateChange.findFirst({ where: eventWhere(data) });
  if (!row) return;
  const pending: Array<Promise<string>> = [];
  if (!row.realtimePublishedAt) {
    pending.push(queue.enqueue("test.flaky_realtime", data, { jobId: `test.flaky_realtime_${row.id}` }));
  }
  if (!row.domainReceivedAt) {
    pending.push(queue.enqueue("test.flaky_detected", data, { jobId: `test.flaky_detected_${row.id}` }));
  }
  const results = await Promise.allSettled(pending);
  if (results.some((result) => result.status === "rejected")) {
    throw new Error("A flaky state delivery enqueue failed");
  }
}

export async function sweepFlakyStateChanges(db: PrismaClient, queue: Enqueue): Promise<void> {
  const pending = await findPendingFlakyStateChanges(db);
  let failures = 0;
  for (const { id: eventId, projectId, project } of pending) {
    try {
      await dispatchFlakyStateChange(db, queue, { eventId, projectId, orgId: project.orgId });
    } catch {
      failures++;
    }
  }
  if (failures) throw new Error(`${failures} flaky state deliveries remain pending`);
}
