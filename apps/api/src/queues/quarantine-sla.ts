import {
  createTenantDb,
  findDueQuarantineSlaRecords,
  findPendingQuarantineSlaEvents,
  type DueQuarantineSlaRecord,
  type PrismaClient,
} from "@testpulse/db";
import { quarantineSlaThresholds } from "@testpulse/shared";
import type { CreatedNotification } from "../modules/notifications/notification-delivery";
import { notifyQuarantineSla } from "../modules/notifications/quarantine-sla-notifications";
import type { JobData, QueueClient } from "./registry";
import { recordQuarantineWebhookEvent } from "../modules/webhooks/webhook-events";

export type QuarantineSlaJobName = "quarantine.sla_warning" | "quarantine.sla_escalated" | "quarantine.overdue";

const SWEEP_BATCH_SIZE = 100;
const SWEEP_BATCHES = 10;
const OPEN = { in: ["ACTIVE" as const, "INVESTIGATING" as const] };

/** Each marker requires the one before it, so a catch-up sweep sets them strictly in order. */
const MARKER_STEPS = [
  { marker: "warnedAt", ready: {}, set: (at: Date) => ({ warnedAt: at }), unset: { warnedAt: null } },
  {
    marker: "escalatedAt",
    ready: { warnedAt: { not: null } },
    set: (at: Date) => ({ escalatedAt: at }),
    unset: { escalatedAt: null },
  },
  {
    marker: "overdueFlaggedAt",
    ready: { escalatedAt: { not: null } },
    set: (at: Date) => ({ overdueFlaggedAt: at }),
    unset: { overdueFlaggedAt: null },
  },
] as const;

const RECEIPTS = {
  "quarantine.sla_warning": { where: { warnedAt: { not: null }, warnedReceivedAt: null }, set: "warnedReceivedAt" },
  "quarantine.sla_escalated": {
    where: { escalatedAt: { not: null }, escalatedReceivedAt: null },
    set: "escalatedReceivedAt",
  },
  "quarantine.overdue": {
    where: { overdueFlaggedAt: { not: null }, overdueReceivedAt: null },
    set: "overdueReceivedAt",
  },
} as const;

/**
 * Sets every due SLA marker once. Each write is conditional on the marker still being empty, the previous marker
 * being set, the record still open with the discovered due date, and the tenant still live, so retries, overlapping
 * sweeps and `slaDays` changes cannot duplicate or misplace a marker (P06-S05 tasks 2–5).
 */
export async function applyQuarantineSlaMarkers(db: PrismaClient, now: Date): Promise<number> {
  let marked = 0;
  // Bounded batches let a woken free-tier worker catch up a backlog without one unbounded query.
  for (let batch = 0; batch < SWEEP_BATCHES; batch++) {
    const due = await findDueQuarantineSlaRecords(db, now, SWEEP_BATCH_SIZE);
    const before = marked;
    marked += await markRecords(db, due, now);
    if (due.length < SWEEP_BATCH_SIZE || marked === before) break;
  }
  return marked;
}

async function markRecords(db: PrismaClient, due: DueQuarantineSlaRecord[], now: Date): Promise<number> {
  let marked = 0;
  for (const record of due) {
    const tenant = createTenantDb(db, { orgId: record.orgId, projectId: record.projectId });
    const thresholds = quarantineSlaThresholds(record.createdAt, record.slaDueAt);
    for (const step of MARKER_STEPS) {
      if (thresholds[step.marker].getTime() > now.getTime()) break;
      const { count } = await tenant.quarantineRecord.updateMany({
        where: {
          id: record.id,
          status: OPEN,
          slaDueAt: record.slaDueAt,
          project: { orgId: record.orgId, deletedAt: null, org: { deletedAt: null } },
          ...step.unset,
          ...step.ready,
        },
        data: step.set(now),
      });
      marked += count;
    }
  }
  return marked;
}

export async function receiveQuarantineSlaEvent(
  db: PrismaClient,
  data: JobData<QuarantineSlaJobName>,
  name: QuarantineSlaJobName,
  now: Date,
): Promise<CreatedNotification[]> {
  const receipt = RECEIPTS[name];
  // The receipt and the notifications commit together: a failed attempt leaves both for the retry, and a
  // delivered receipt stops a late duplicate job before it reaches the router.
  return await createTenantDb(db, data).$transaction(async (tx) => {
    const { count } = await tx.quarantineRecord.updateMany({
      where: {
        id: data.quarantineId,
        project: { orgId: data.orgId, deletedAt: null, org: { deletedAt: null } },
        ...receipt.where,
      },
      data: { [receipt.set]: now },
    });
    if (!count) return [];
    await recordQuarantineWebhookEvent(tx, name, data.quarantineId, data.quarantineId, now);
    return await notifyQuarantineSla(tx, data, name);
  });
}

export async function sweepQuarantineSlaEvents(db: PrismaClient, queue: Pick<QueueClient, "enqueue">): Promise<void> {
  const pending = await findPendingQuarantineSlaEvents(db);
  let failures = 0;
  for (const { name, data } of pending) {
    try {
      await queue.enqueue(name, data, { jobId: `${name}_${data.quarantineId}` });
    } catch {
      failures++;
    }
  }
  if (failures) throw new Error(`${failures} quarantine SLA deliveries remain pending`);
}
