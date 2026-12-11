import { createTenantDb, findDueWebhookDeliveries, type PrismaClient } from "@testpulse/db";
import type { WebhookDeliveryJob } from "@testpulse/shared";
import { decryptSecret } from "../lib/secret-box";
import { sendWebhook, type WebhookRequest, type WebhookResponse } from "../modules/webhooks/webhook-sender";
import { signWebhookPayload } from "../modules/webhooks/webhook-signature";
import type { QueueClient } from "./registry";

export const MAX_WEBHOOK_ATTEMPTS = 5;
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
      webhook: { select: { url: true, secretCiphertext: true } },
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
  return outcome;
}
