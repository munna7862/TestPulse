import {
  AnnotationMentionJobSchema,
  AssignableOrgRoleSchema,
  FlakyStateEventJobSchema,
  NotificationEmailJobSchema,
  OrgIdSchema,
  OrgRoleSchema,
  ProjectIdSchema,
  QuarantineLifecycleJobSchema,
  QuarantineSlaJobSchema,
  RunCompletionJobSchema,
  WebhookDeliveryJobSchema,
} from "@testpulse/shared";
import { Queue, type ConnectionOptions } from "bullmq";
import { z } from "zod";

/** Queue names. Webhooks have their own queue so slow endpoints never hold up domain events. */
export const QUEUES = ["system", "domain-events", "flaky-analysis", "webhooks"] as const;
export type QueueName = (typeof QUEUES)[number];

/**
 * Every job name maps to its queue and a Zod schema; job data is validated on enqueue AND on processing
 * (AGENTS.md §2). Tenant-bound jobs must include orgId/projectId (ADR-006 layer 4).
 */
export const JOBS = {
  "system.heartbeat": {
    queue: "system",
    schema: z.object({ scheduledAt: z.iso.datetime().optional() }),
  },
  "tenant.purge-org": {
    queue: "system",
    schema: z.object({ orgId: OrgIdSchema }).strict(),
  },
  "tenant.purge-project": {
    queue: "system",
    schema: z.object({ orgId: OrgIdSchema, projectId: ProjectIdSchema }).strict(),
  },
  "system.purge-sweep": {
    queue: "system",
    schema: z.object({ batchSize: z.number().int().min(1).max(200).default(50) }).strict(),
  },
  "system.run-completion-sweep": {
    queue: "system",
    schema: z.strictObject({}),
  },
  "system.quarantine-sla-sweep": {
    queue: "system",
    schema: z.strictObject({}),
  },
  "system.notification-cleanup": {
    queue: "system",
    schema: z.strictObject({}),
  },
  "system.daily-metrics-reconcile": {
    queue: "system",
    schema: z.strictObject({}),
  },
  "system.retention-sweep": {
    queue: "system",
    schema: z.strictObject({}),
  },
  "flaky-analysis": { queue: "flaky-analysis", schema: RunCompletionJobSchema },
  "run.failed": { queue: "domain-events", schema: RunCompletionJobSchema },
  "run.recovered": { queue: "domain-events", schema: RunCompletionJobSchema },
  "quarantine.created": { queue: "domain-events", schema: QuarantineLifecycleJobSchema },
  "quarantine.closed": { queue: "domain-events", schema: QuarantineLifecycleJobSchema },
  "annotation.mentioned": { queue: "domain-events", schema: AnnotationMentionJobSchema },
  "notification.email": { queue: "domain-events", schema: NotificationEmailJobSchema },
  "quarantine.sla_warning": { queue: "domain-events", schema: QuarantineSlaJobSchema },
  "quarantine.sla_escalated": { queue: "domain-events", schema: QuarantineSlaJobSchema },
  "quarantine.overdue": { queue: "domain-events", schema: QuarantineSlaJobSchema },
  "test.flaky_realtime": { queue: "system", schema: FlakyStateEventJobSchema },
  "webhook.deliver": { queue: "webhooks", schema: WebhookDeliveryJobSchema },
  "test.flaky_detected": { queue: "domain-events", schema: FlakyStateEventJobSchema },
  "member.access_changed": {
    queue: "domain-events",
    schema: z
      .object({
        orgId: OrgIdSchema,
        userId: z.uuid(),
        reason: z.enum(["removed", "left", "role_changed"]),
        previousRole: OrgRoleSchema,
        newRole: OrgRoleSchema.nullable(),
      })
      .strict(),
  },
  "member.invited": {
    queue: "domain-events",
    schema: z
      .object({
        orgId: OrgIdSchema,
        invitationId: OrgIdSchema,
        invitedById: z.uuid(),
        role: AssignableOrgRoleSchema,
      })
      .strict(),
  },
} as const satisfies Record<string, { queue: QueueName; schema: z.ZodType }>;

export type JobName = keyof typeof JOBS;
export type JobData<N extends JobName> = z.infer<(typeof JOBS)[N]["schema"]>;

export const HEARTBEAT_KEY = "tp:worker:heartbeat";
export const HEARTBEAT_SCHEDULER_ID = "system.heartbeat.every-minute";
export const PURGE_SWEEP_SCHEDULER_ID = "system.purge-sweep.every-15m";
export const PURGE_SWEEP_INTERVAL_MS = 15 * 60_000;
export const RUN_COMPLETION_SWEEP_SCHEDULER_ID = "system.run-completion-sweep.every-minute";
export const QUARANTINE_SLA_SWEEP_SCHEDULER_ID = "system.quarantine-sla-sweep.every-15m";
export const QUARANTINE_SLA_SWEEP_INTERVAL_MS = 15 * 60_000;
export const NOTIFICATION_CLEANUP_SCHEDULER_ID = "system.notification-cleanup.daily";
export const NOTIFICATION_CLEANUP_INTERVAL_MS = 24 * 60 * 60_000;
export const DAILY_METRICS_SCHEDULER_ID = "system.daily-metrics-reconcile.daily";
/** 00:15 UTC every day, after the previous UTC day has closed (P08-S01). */
export const DAILY_METRICS_CRON = "15 0 * * *";
export const RETENTION_SWEEP_SCHEDULER_ID = "system.retention-sweep.daily";
/** 00:45 UTC every day, after the nightly metric reconciliation has read the previous day (P04-S06). */
export const RETENTION_SWEEP_CRON = "45 0 * * *";

export interface QueueClient {
  enqueue<N extends JobName>(name: N, data: JobData<N>, opts?: { jobId?: string; delayMs?: number }): Promise<string>;
  queue(name: QueueName): Queue;
  close(): Promise<void>;
}

export interface CreateQueueClientOptions {
  /** Upper bound for `enqueue()` so a stalled or reconnecting Redis never stalls an HTTP request. */
  enqueueTimeoutMs?: number;
  /** Optional listener for BullMQ Queue error events (prevents unhandled 'error' crashes). */
  onError?: (error: unknown) => void;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  // Attach a fallback catch so a late rejection after timeout never triggers unhandledRejection.
  promise.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/** Producer side: used by API handlers (after DB commit) and by workers enqueueing follow-up jobs. */
export function createQueueClient(
  connection: ConnectionOptions,
  prefix = "tp",
  { enqueueTimeoutMs = 1_000, onError }: CreateQueueClientOptions = {},
): QueueClient {
  const queues = new Map<QueueName, Queue>(
    QUEUES.map((name) => {
      const q = new Queue(name, {
        connection,
        prefix,
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: "exponential", delay: 1_000 },
          removeOnComplete: 1_000,
          removeOnFail: 5_000,
        },
      });
      q.on("error", (error) => onError?.(error));
      return [name, q];
    }),
  );

  const get = (name: QueueName): Queue => {
    const queue = queues.get(name);
    if (!queue) throw new Error(`Unknown queue ${name}`);
    return queue;
  };

  return {
    async enqueue(name, data, opts) {
      const definition = JOBS[name];
      const parsed = definition.schema.parse(data);
      const retriedBySweep =
        name === "run.failed" ||
        name === "run.recovered" ||
        name === "quarantine.created" ||
        name === "quarantine.closed" ||
        name === "annotation.mentioned" ||
        name === "notification.email" ||
        name === "quarantine.sla_warning" ||
        name === "quarantine.sla_escalated" ||
        name === "quarantine.overdue" ||
        name === "flaky-analysis" ||
        name === "test.flaky_detected" ||
        name === "test.flaky_realtime" ||
        name === "webhook.deliver";
      const job = await withTimeout(
        get(definition.queue).add(name, parsed, {
          ...(opts?.jobId ? { jobId: opts.jobId } : {}),
          ...(opts?.delayMs ? { delay: opts.delayMs } : {}),
          ...(retriedBySweep ? { removeOnFail: true } : {}),
        }),
        enqueueTimeoutMs,
        `Queue enqueue (${name})`,
      );
      return job.id ?? "";
    },
    queue: get,
    async close() {
      await Promise.all([...queues.values()].map((queue) => queue.close()));
    },
  };
}
