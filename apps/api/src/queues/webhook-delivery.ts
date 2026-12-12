import {
  createTenantDb,
  deleteWebhookDeliveriesBefore,
  findDueWebhookDeliveries,
  type PrismaClient,
  type TenantDb,
} from "@testpulse/db";
import { WEBHOOK_DELIVERY_RETENTION_DAYS, type WebhookDeliveryJob } from "@testpulse/shared";
import { decryptSecret } from "../lib/secret-box";
import { sendWebhook, type WebhookRequest, type WebhookResponse } from "../modules/webhooks/webhook-sender";
import { signWebhookPayload } from "../modules/webhooks/webhook-signature";
import type { QueueClient } from "./registry";

export const MAX_WEBHOOK_ATTEMPTS = 5;
/** Failed attempts in a row, across deliveries, that turn a webhook off. */
export const WEBHOOK_DISABLE_AFTER_FAILURES = 20;
/** Wait before attempts 2 to 5. */
export const WEBHOOK_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000] as const;
/** A claimed attempt holds the row this long, longer than the 10 second request limit. */
const CLAIM_MS = 60_000;

export interface WebhookDeliveryDeps {
  key: Buffer;
  send?: (request: WebhookRequest) => Promise<WebhookResponse>;
}

export async function sweepWebhookDeliveries(
  db: PrismaClient,
  queue: Pick<QueueClient, "enqueue">,
  now: Date,
): Promise<number> {
  const due = await findDueWebhookDeliveries(db, now);
  for (const { attempt, data } of due) {
    await queue.enqueue("webhook.deliver", data, { jobId: `webhook.deliver_${data.deliveryId}_${attempt}` });
  }
  return due.length;
}

/** Daily cleanup: the delivery log keeps 30 days. */
export async function cleanUpWebhookDeliveries(db: PrismaClient, now: Date): Promise<number> {
  return deleteWebhookDeliveriesBefore(db, new Date(now.getTime() - WEBHOOK_DELIVERY_RETENTION_DAYS * 86_400_000));
}

export type WebhookAttemptOutcome = "delivered" | "retrying" | "failed" | "skipped";

/**
 * Makes one attempt. The row is claimed first, so a sweep and a queued job never send the same attempt twice; the
 * result is recorded on the row, and a failure moves the next attempt out until the fifth one fails for good.
 */
export async function attemptWebhookDelivery(
  db: PrismaClient,
  deps: WebhookDeliveryDeps,
  job: WebhookDeliveryJob,
  now: Date,
): Promise<WebhookAttemptOutcome> {
  const tenant = createTenantDb(db, job);
  const { count } = await tenant.webhookDelivery.updateMany({
    where: {
      id: job.deliveryId,
      status: "PENDING",
      nextAttemptAt: { lte: now },
      webhook: { active: true },
      project: { deletedAt: null, org: { deletedAt: null } },
    },
    data: { nextAttemptAt: new Date(now.getTime() + CLAIM_MS) },
  });
  if (!count) return "skipped";
  const delivery = await tenant.webhookDelivery.findFirst({
    where: { id: job.deliveryId },
    select: {
      id: true,
      eventType: true,
      payload: true,
      attempt: true,
      webhook: { select: { id: true, url: true, secretCiphertext: true } },
    },
  });
  if (!delivery) return "skipped";

  const body = JSON.stringify(delivery.payload);
  const timestamp = Math.floor(now.getTime() / 1000);
  let secret: string | undefined;
  try {
    secret = decryptSecret(deps.key, delivery.webhook.secretCiphertext, `webhook:${job.projectId}`);
  } catch {
    // A changed encryption key cannot sign; the attempt is recorded as failed instead of retrying silently.
  }
  const result: WebhookResponse = secret
    ? await (deps.send ?? sendWebhook)({
        url: delivery.webhook.url,
        body,
        headers: {
          "user-agent": "TestPulse-Webhooks/1",
          "x-testpulse-event": delivery.eventType,
          "x-testpulse-delivery": delivery.id,
          "x-testpulse-timestamp": String(timestamp),
          "x-testpulse-signature": signWebhookPayload(secret, timestamp, body),
        },
      })
    : { ok: false, latencyMs: 0, error: "The signing secret could not be decrypted; rotate the secret" };

  const attempt = delivery.attempt + 1;
  const outcome: WebhookAttemptOutcome = result.ok
    ? "delivered"
    : attempt >= MAX_WEBHOOK_ATTEMPTS
      ? "failed"
      : "retrying";
  const retryAt = new Date(now.getTime() + (WEBHOOK_RETRY_DELAYS_MS[attempt - 1] ?? 0));
  await tenant.webhookDelivery.updateMany({
    where: { id: delivery.id },
    data: {
      attempt,
      status: outcome === "delivered" ? "SUCCEEDED" : outcome === "failed" ? "FAILED" : "PENDING",
      responseCode: result.status ?? null,
      latencyMs: result.latencyMs,
      error: result.ok ? null : result.error.slice(0, 500),
      ...(outcome === "delivered" ? { deliveredAt: now } : {}),
      ...(outcome === "retrying" ? { nextAttemptAt: retryAt } : {}),
    },
  });
  if (result.ok) {
    await tenant.webhook.updateMany({
      where: { id: delivery.webhook.id, consecutiveFailures: { gt: 0 } },
      data: { consecutiveFailures: 0 },
    });
  } else {
    await countWebhookFailure(tenant, job, delivery.webhook, now);
  }
  return outcome;
}

/**
 * Adds a failed attempt to the webhook's run of failures. The attempt that reaches 20 turns the webhook off and tells
 * the project's admins in the app; its pending deliveries wait until an admin turns it back on.
 */
async function countWebhookFailure(
  tenant: TenantDb,
  job: WebhookDeliveryJob,
  webhook: { id: string; url: string },
  now: Date,
): Promise<void> {
  await tenant.$transaction(async (tx) => {
    await tx.webhook.updateMany({ where: { id: webhook.id }, data: { consecutiveFailures: { increment: 1 } } });
    const { count } = await tx.webhook.updateMany({
      where: { id: webhook.id, active: true, consecutiveFailures: { gte: WEBHOOK_DISABLE_AFTER_FAILURES } },
      data: { active: false },
    });
    if (!count) return;
    const admins = await tx.orgMember.findMany({
      where: { orgId: job.orgId, role: { in: ["OWNER", "ADMIN"] } },
      select: { userId: true },
    });
    const host = new URL(webhook.url).host;
    await tx.notification.createMany({
      data: admins.map(({ userId }) => ({
        orgId: job.orgId,
        projectId: job.projectId,
        userId,
        type: "webhook.disabled",
        title: "A webhook was turned off",
        body: `Deliveries to ${host} failed ${WEBHOOK_DISABLE_AFTER_FAILURES} times in a row. Check the endpoint, then turn the webhook back on.`,
        linkPath: "/settings/webhooks",
        dedupeKey: `webhook.disabled:${webhook.id}:${now.getTime()}`,
        emailHandledAt: now,
      })),
      skipDuplicates: true,
    });
  });
}
