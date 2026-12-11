import crypto from "node:crypto";
import type { TenantTransaction } from "@testpulse/db";
import type { WebhookEventType } from "@testpulse/shared";

/** A stable event ID from the event type and its source row, so retries and sweeps never create a second event. */
export function webhookEventId(type: WebhookEventType, sourceId: string): string {
  const hex = crypto.createHash("sha256").update(`${type}:${sourceId}`).digest("hex");
  // RFC 9562 version 8 (custom) layout: keep the variant bits valid so the ID passes UUID checks.
  const variant = ((parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export interface WebhookEvent {
  projectId: string;
  type: WebhookEventType;
  /** The row the event came from (run, quarantine transition, flaky state change or quarantine record). */
  sourceId: string;
  occurredAt: Date;
  data: Record<string, string | number | boolean | null | string[]>;
}

/**
 * Queues the event for every active webhook of the project that subscribed to its type. Called inside the receiving
 * transaction, so the event's receipt and its deliveries commit together.
 */
export async function recordWebhookEvent(tx: TenantTransaction, event: WebhookEvent): Promise<number> {
  const webhooks = await tx.webhook.findMany({
    where: { active: true, events: { has: event.type } },
    select: { id: true },
  });
  if (webhooks.length === 0) return 0;
  const eventId = webhookEventId(event.type, event.sourceId);
  const payload = { id: eventId, type: event.type, createdAt: event.occurredAt.toISOString(), data: event.data };
  const { count } = await tx.webhookDelivery.createMany({
    data: webhooks.map((webhook) => ({
      projectId: event.projectId,
      webhookId: webhook.id,
      eventId,
      eventType: event.type,
      payload,
    })),
    skipDuplicates: true,
  });
  return count;
}

/** Run events carry the run's identity and counts, never test output. */
export async function recordRunWebhookEvent(
  tx: TenantTransaction,
  type: "run.failed" | "run.recovered",
  runId: string,
  now: Date,
): Promise<void> {
  const run = await tx.testRun.findFirst({
    where: { id: runId },
    select: {
      id: true,
      projectId: true,
      runNumber: true,
      status: true,
      branch: true,
      commitSha: true,
      ciProvider: true,
      totalCount: true,
      passedCount: true,
      failedCount: true,
      skippedCount: true,
      flakyCount: true,
      durationMs: true,
      finishedAt: true,
    },
  });
  if (!run) return;
  await recordWebhookEvent(tx, {
    projectId: run.projectId,
    type,
    sourceId: run.id,
    occurredAt: run.finishedAt ?? now,
    data: {
      runId: run.id,
      runNumber: run.runNumber,
      status: run.status,
      branch: run.branch,
      commitSha: run.commitSha,
      ciProvider: run.ciProvider,
      total: run.totalCount,
      passed: run.passedCount,
      failed: run.failedCount,
      skipped: run.skippedCount,
      flaky: run.flakyCount,
      durationMs: run.durationMs,
    },
  });
}

/** Quarantine events carry the record, the test and the status; reasons and notes stay in TestPulse. */
export async function recordQuarantineWebhookEvent(
  tx: TenantTransaction,
  type: Exclude<WebhookEventType, "run.failed" | "run.recovered" | "test.flaky_detected">,
  quarantineId: string,
  sourceId: string,
  now: Date,
): Promise<void> {
  const record = await tx.quarantineRecord.findFirst({
    where: { id: quarantineId },
    select: {
      id: true,
      projectId: true,
      status: true,
      slaDueAt: true,
      testCase: { select: { id: true, title: true, titlePath: true } },
    },
  });
  if (!record) return;
  await recordWebhookEvent(tx, {
    projectId: record.projectId,
    type,
    sourceId,
    occurredAt: now,
    data: {
      quarantineId: record.id,
      status: record.status,
      slaDueAt: record.slaDueAt.toISOString(),
      testCaseId: record.testCase.id,
      testTitle: record.testCase.title,
      titlePath: record.testCase.titlePath,
    },
  });
}
