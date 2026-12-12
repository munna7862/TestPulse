import type { PrismaClient } from "@testpulse/db";
import type { Redis } from "ioredis";
import type { RealtimePublisher } from "../realtime/publisher";
import { publishFlakyStateChange, sweepFlakyStateChanges, receiveFlakyStateChange } from "./flaky-state-delivery";
import { pushNotifications } from "../modules/notifications/notification-delivery";
import { analyzeCompletedRun } from "./flaky-analysis";
import { reconcileDailyMetrics, refreshDailyMetrics } from "./daily-metrics";
import { cleanUpReadNotifications } from "./notification-cleanup";
import {
  deliverNotificationEmail,
  sendNotificationDigests,
  sweepNotificationEmails,
  type NotificationEmailDeps,
} from "./notification-email";
import { purgeSoftDeletedOrg, purgeSoftDeletedProject, sweepSoftDeletedTenants } from "./purge";
import { sweepExpiredRuns } from "./retention";
import { receiveQuarantineLifecycleEvent, sweepQuarantineLifecycleEvents } from "./quarantine-lifecycle-delivery";
import { receiveAnnotationMentionEvent, sweepAnnotationMentionEvents } from "./annotation-mention-delivery";
import { applyQuarantineSlaMarkers, receiveQuarantineSlaEvent, sweepQuarantineSlaEvents } from "./quarantine-sla";
import { HEARTBEAT_KEY, type JobData, type JobName, type QueueClient } from "./registry";
import { receiveRunCompletionEvent, sweepFlakyAnalyses, sweepRunCompletions } from "./run-completion";
import { sweepStaleRuns } from "./run-reaper";
import {
  attemptWebhookDelivery,
  cleanUpWebhookDeliveries,
  sweepWebhookDeliveries,
  type WebhookDeliveryDeps,
} from "./webhook-delivery";

/** Minimal Redis surface processors may use (keeps them testable with ioredis-mock). */
export type ProcessorRedis = Pick<Redis, "get" | "set" | "del">;

export interface ProcessorDeps {
  redis: ProcessorRedis;
  now: () => Date;
  db?: PrismaClient;
  queue?: Pick<QueueClient, "enqueue">;
  /** `emit` is optional so callers that only push flaky changes or notifications need not provide it. */
  realtime?: Pick<RealtimePublisher, "emitFlakyStateChange" | "emitNotificationNew"> &
    Partial<Pick<RealtimePublisher, "emit">>;
  /** Present only when notification email can be delivered (see `notificationEmailDeps`). */
  notificationEmail?: NotificationEmailDeps;
  /** Present only when webhook secrets can be decrypted (see `webhookEncryptionKey`). */
  webhooks?: WebhookDeliveryDeps;
}

export type Processor<N extends JobName> = (data: JobData<N>, deps: ProcessorDeps) => Promise<void>;
export type ProcessedJobName = JobName;
export type ProcessorMap = { [N in ProcessedJobName]: Processor<N> };

function requireDb(deps: ProcessorDeps): PrismaClient {
  if (!deps.db) throw new Error("Database client is required for this processor.");
  return deps.db;
}

/**
 * Processors are plain functions with injected dependencies so they are unit-testable without BullMQ
 * (backend skill §4). Queue wiring is covered by the contract suite.
 */
export const processors: ProcessorMap = {
  "system.heartbeat": async (_data, { redis, now }) => {
    await redis.set(HEARTBEAT_KEY, now().toISOString(), "EX", 300);
  },
  "tenant.purge-org": async (data, deps) => {
    await purgeSoftDeletedOrg(requireDb(deps), data.orgId);
  },
  "tenant.purge-project": async (data, deps) => {
    await purgeSoftDeletedProject(requireDb(deps), data.orgId, data.projectId);
  },
  "system.purge-sweep": async (data, deps) => {
    await sweepSoftDeletedTenants(requireDb(deps), data.batchSize);
  },
  "system.run-completion-sweep": async (_data, deps) => {
    if (!deps.queue) throw new Error("Queue client is required for the run completion sweep.");
    const db = requireDb(deps);
    await Promise.all([
      sweepRunCompletions(db, deps.queue),
      sweepFlakyAnalyses(db, deps.queue),
      sweepQuarantineLifecycleEvents(db, deps.queue),
      sweepAnnotationMentionEvents(db, deps.queue),
      sweepQuarantineSlaEvents(db, deps.queue),
      sweepStaleRuns(db, deps.now(), deps.realtime),
      refreshDailyMetrics(db, deps.now()),
      ...(deps.realtime ? [sweepFlakyStateChanges(db, deps.queue)] : []),
      ...(deps.notificationEmail
        ? [
            sweepNotificationEmails(db, deps.queue, deps.now()),
            sendNotificationDigests(db, deps.notificationEmail, deps.now()),
          ]
        : []),
      ...(deps.webhooks ? [sweepWebhookDeliveries(db, deps.queue, deps.now())] : []),
    ]);
  },
  "system.quarantine-sla-sweep": async (_data, deps) => {
    await applyQuarantineSlaMarkers(requireDb(deps), deps.now());
  },
  "system.notification-cleanup": async (_data, deps) => {
    await cleanUpReadNotifications(requireDb(deps), deps.now());
    await cleanUpWebhookDeliveries(requireDb(deps), deps.now());
  },
  "system.daily-metrics-reconcile": async (_data, deps) => {
    await reconcileDailyMetrics(requireDb(deps), deps.now());
  },
  "system.retention-sweep": async (_data, deps) => {
    await sweepExpiredRuns(requireDb(deps), deps.now());
  },
  "flaky-analysis": async (data, deps) => {
    await analyzeCompletedRun(requireDb(deps), data, deps.now());
  },
  "test.flaky_realtime": async (data, deps) => {
    if (!deps.realtime) throw new Error("Realtime publisher is required for flaky state delivery");
    await publishFlakyStateChange(requireDb(deps), deps.realtime, data, deps.now);
  },
  "test.flaky_detected": async (data, deps) => {
    await receiveFlakyStateChange(requireDb(deps), data, deps.now());
  },
  "run.failed": async (data, deps) => {
    await pushNotifications(
      deps.realtime,
      await receiveRunCompletionEvent(requireDb(deps), data, "FAILED", deps.now()),
    );
  },
  "run.recovered": async (data, deps) => {
    await receiveRunCompletionEvent(requireDb(deps), data, "RECOVERED", deps.now());
  },
  "quarantine.created": async (data, deps) => {
    await pushNotifications(
      deps.realtime,
      await receiveQuarantineLifecycleEvent(requireDb(deps), data, "quarantine.created", deps.now()),
    );
  },
  "quarantine.closed": async (data, deps) => {
    await pushNotifications(
      deps.realtime,
      await receiveQuarantineLifecycleEvent(requireDb(deps), data, "quarantine.closed", deps.now()),
    );
  },
  "annotation.mentioned": async (data, deps) => {
    await pushNotifications(deps.realtime, await receiveAnnotationMentionEvent(requireDb(deps), data, deps.now()));
  },
  "notification.email": async (data, deps) => {
    // Without delivery configured the sweep never enqueues; a job left from before stays pending, not skipped.
    if (!deps.notificationEmail) throw new Error("Notification email is not configured in this worker");
    await deliverNotificationEmail(requireDb(deps), deps.notificationEmail, data, deps.now());
  },
  "quarantine.sla_warning": async (data, deps) => {
    await pushNotifications(
      deps.realtime,
      await receiveQuarantineSlaEvent(requireDb(deps), data, "quarantine.sla_warning", deps.now()),
    );
  },
  "quarantine.sla_escalated": async (data, deps) => {
    await pushNotifications(
      deps.realtime,
      await receiveQuarantineSlaEvent(requireDb(deps), data, "quarantine.sla_escalated", deps.now()),
    );
  },
  "quarantine.overdue": async (data, deps) => {
    await pushNotifications(
      deps.realtime,
      await receiveQuarantineSlaEvent(requireDb(deps), data, "quarantine.overdue", deps.now()),
    );
  },
  "webhook.deliver": async (data, deps) => {
    // Without the key the sweep never enqueues; a leftover job keeps its row pending rather than failing it.
    if (!deps.webhooks) throw new Error("Webhook delivery is not configured in this worker");
    await attemptWebhookDelivery(requireDb(deps), deps.webhooks, data, deps.now());
  },
  /** Socket room eviction on membership removal/downgrade attaches in P05-S01. */
  "member.access_changed": async () => undefined,
  /** Notification router subscription on new org invitation attaches in P07. */
  "member.invited": async () => undefined,
};
