import type { PrismaClient } from "@testpulse/db";
import { Worker } from "bullmq";
import type { FastifyBaseLogger } from "fastify";
import { createRedis, type Redis } from "./lib/redis";
import { resolveProjectRoomVersion } from "./plugins/tenant-context";
import { createVersionedRealtimePublisher } from "./realtime/publisher";
import {
  processors as defaultProcessors,
  type ProcessedJobName,
  type ProcessorDeps,
  type ProcessorMap,
} from "./queues/processors";
import type { NotificationEmailDeps } from "./queues/notification-email";
import {
  createQueueClient,
  HEARTBEAT_SCHEDULER_ID,
  JOBS,
  NOTIFICATION_CLEANUP_INTERVAL_MS,
  NOTIFICATION_CLEANUP_SCHEDULER_ID,
  DAILY_METRICS_CRON,
  DAILY_METRICS_SCHEDULER_ID,
  RETENTION_SWEEP_CRON,
  RETENTION_SWEEP_SCHEDULER_ID,
  PURGE_SWEEP_INTERVAL_MS,
  PURGE_SWEEP_SCHEDULER_ID,
  QUARANTINE_SLA_SWEEP_INTERVAL_MS,
  QUARANTINE_SLA_SWEEP_SCHEDULER_ID,
  QUEUES,
  RUN_COMPLETION_SWEEP_SCHEDULER_ID,
} from "./queues/registry";

export interface WorkerHandle {
  close: () => Promise<void>;
}

export interface StartWorkersOptions {
  log: Pick<FastifyBaseLogger, "info" | "warn" | "error">;
  redisUrl?: string | undefined;
  db?: PrismaClient;
  processors?: ProcessorMap;
  /** Key prefix for BullMQ (tests use a unique prefix). */
  prefix?: string;
  now?: () => Date;
  signal?: AbortSignal;
  /** Turns on notification email (P07-S02); see `notificationEmailDeps`. */
  notificationEmail?: NotificationEmailDeps | undefined;
  /** Turns on webhook delivery (P07-S05) with the key that decrypts signing secrets. */
  webhookKey?: Buffer | undefined;
}

function isProcessedJobName(name: string): name is ProcessedJobName {
  return Object.hasOwn(JOBS, name);
}

/**
 * Starts all BullMQ workers. In the free deployment profile this runs inside the API process
 * (`RUN_WORKERS_IN_PROCESS=true`); in the paid profile `worker.ts` runs as its own service.
 * Repeatable jobs are (re)registered idempotently on every start, because free-tier Redis is not
 * persistent (master plan §4.4 rule 1, SC-OPS-004).
 */
export async function startWorkers({
  log,
  redisUrl,
  db,
  processors = defaultProcessors,
  prefix = "tp",
  now = () => new Date(),
  signal,
  notificationEmail,
  webhookKey,
}: StartWorkersOptions): Promise<WorkerHandle> {
  signal?.throwIfAborted();
  if (!redisUrl) {
    log.warn("REDIS_URL is not set: background workers are disabled");
    return { close: async () => undefined };
  }

  const connection: Redis = createRedis(redisUrl, { forWorker: true });
  const client = createQueueClient(connection, prefix, {
    onError: (error) => log.error({ err: error }, "queue error"),
  });
  const realtimeRedis = db ? createRedis(redisUrl, { failFast: true }) : undefined;
  if (realtimeRedis) {
    realtimeRedis.on("error", (error) => log.error({ err: error }, "worker realtime Redis error"));
    void realtimeRedis
      .connect()
      .catch((error: unknown) =>
        log.warn({ err: error }, "worker realtime Redis connection failed; delivery remains pending"),
      );
  }
  const deps: ProcessorDeps = {
    redis: connection,
    now,
    queue: client,
    ...(db ? { db } : {}),
    ...(db && notificationEmail ? { notificationEmail } : {}),
    ...(db && webhookKey ? { webhooks: { key: webhookKey } } : {}),
  };
  if (db && realtimeRedis) {
    deps.realtime = createVersionedRealtimePublisher(realtimeRedis.publish.bind(realtimeRedis), (orgId, projectId) =>
      resolveProjectRoomVersion(db, orgId, projectId),
    );
  }

  const workers = QUEUES.map(
    (queueName) =>
      new Worker(
        queueName,
        async (job) => {
          if (!isProcessedJobName(job.name)) throw new Error(`Unknown job ${job.name}`);
          const name = job.name;
          const data: unknown = JOBS[name].schema.parse(job.data);
          // Each processor validates its own data type; the cast is safe after schema.parse above.
          await (processors[name] as (d: unknown, deps: ProcessorDeps) => Promise<void>)(data, deps);
        },
        { connection, prefix, concurrency: 5 },
      ),
  );

  for (const worker of workers) {
    worker.on("failed", (job, error) => {
      log.error({ err: error, job: job?.name, jobId: job?.id }, "job failed");
    });
    worker.on("error", (error) => {
      log.error({ err: error }, "worker error");
    });
  }

  const systemQueue = client.queue("system");
  systemQueue.on("error", (error) => {
    log.error({ err: error }, "queue error");
  });

  const abortStartup = () => connection.disconnect();
  signal?.addEventListener("abort", abortStartup, { once: true });
  try {
    await Promise.all([
      systemQueue.upsertJobScheduler(HEARTBEAT_SCHEDULER_ID, { every: 60_000 }, { name: "system.heartbeat", data: {} }),
      systemQueue.upsertJobScheduler(
        PURGE_SWEEP_SCHEDULER_ID,
        { every: PURGE_SWEEP_INTERVAL_MS },
        { name: "system.purge-sweep", data: {} },
      ),
      ...(db
        ? [
            systemQueue.upsertJobScheduler(
              RUN_COMPLETION_SWEEP_SCHEDULER_ID,
              { every: 60_000 },
              { name: "system.run-completion-sweep", data: {} },
            ),
            systemQueue.upsertJobScheduler(
              QUARANTINE_SLA_SWEEP_SCHEDULER_ID,
              { every: QUARANTINE_SLA_SWEEP_INTERVAL_MS },
              { name: "system.quarantine-sla-sweep", data: {} },
            ),
            systemQueue.upsertJobScheduler(
              NOTIFICATION_CLEANUP_SCHEDULER_ID,
              { every: NOTIFICATION_CLEANUP_INTERVAL_MS },
              { name: "system.notification-cleanup", data: {} },
            ),
            systemQueue.upsertJobScheduler(
              DAILY_METRICS_SCHEDULER_ID,
              { pattern: DAILY_METRICS_CRON, tz: "UTC" },
              { name: "system.daily-metrics-reconcile", data: {} },
            ),
            systemQueue.upsertJobScheduler(
              RETENTION_SWEEP_SCHEDULER_ID,
              { pattern: RETENTION_SWEEP_CRON, tz: "UTC" },
              { name: "system.retention-sweep", data: {} },
            ),
          ]
        : []),
    ]);
  } catch (error) {
    connection.disconnect();
    realtimeRedis?.disconnect();
    await Promise.allSettled([...workers.map((worker) => worker.close(true)), client.close()]);
    throw error;
  } finally {
    signal?.removeEventListener("abort", abortStartup);
  }

  log.info({ queues: QUEUES }, "workers started");

  return {
    close: async () => {
      await Promise.all(workers.map((worker) => worker.close()));
      await client.close();
      connection.disconnect();
      realtimeRedis?.disconnect();
      log.info("workers stopped");
    },
  };
}
