import { createTenantDb, type PrismaClient } from "@testpulse/db";
import type { JobData, QueueClient } from "./registry";

type RunJob = JobData<"flaky-analysis">;
type Enqueue = Pick<QueueClient, "enqueue">;

export async function dispatchRunCompletion(db: PrismaClient, queue: Enqueue, data: RunJob): Promise<void> {
  const tenant = createTenantDb(db, data);
  const where = {
    id: data.runId,
    project: { orgId: data.orgId, deletedAt: null, org: { deletedAt: null } },
    completionDispatchPending: true,
  };
  const pending = await tenant.testRun.findFirst({ where, select: { completionDomainEvent: true } });
  if (!pending) return;

  await queue.enqueue("flaky-analysis", data, { jobId: `flaky-analysis_${data.runId}` });
  if (pending.completionDomainEvent) {
    const name = pending.completionDomainEvent === "FAILED" ? "run.failed" : "run.recovered";
    await queue.enqueue(name, data, { jobId: `${name}_${data.runId}` });
    return;
  }
  await tenant.testRun.updateMany({ where, data: { completionDispatchPending: false } });
}

export async function sweepRunCompletions(db: PrismaClient, queue: Enqueue): Promise<void> {
  // Job discovery only. Each dispatch checks its organization and project through the tenant client.
  const pending = await db.testRun.findMany({
    where: { completionDispatchPending: true, project: { deletedAt: null, org: { deletedAt: null } } },
    select: { id: true, projectId: true, project: { select: { orgId: true } } },
    orderBy: { id: "asc" },
    take: 50,
  });
  for (const { id: runId, projectId, project } of pending) {
    await dispatchRunCompletion(db, queue, { orgId: project.orgId, projectId, runId });
  }
}

export async function receiveRunCompletionEvent(
  db: PrismaClient,
  data: RunJob,
  kind: "FAILED" | "RECOVERED",
  now: Date,
): Promise<void> {
  // Keep the received event on the run for the future notification consumer, even if Redis is reset.
  await createTenantDb(db, data).testRun.updateMany({
    where: {
      id: data.runId,
      project: { orgId: data.orgId, deletedAt: null, org: { deletedAt: null } },
      completionDomainEvent: kind,
      completionDomainReceivedAt: null,
    },
    data: { completionDomainReceivedAt: now, completionDispatchPending: false },
  });
}
