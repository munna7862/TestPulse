import crypto from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import type { CreatedWebhook, WebhookEventPayload } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { TestMailer } from "../../src/lib/mailer";
import type { WebhookRequest, WebhookResponse } from "../../src/modules/webhooks/webhook-sender";
import { verifyWebhookSignature } from "../../src/modules/webhooks/webhook-signature";
import {
  attemptWebhookDelivery,
  MAX_WEBHOOK_ATTEMPTS,
  sweepWebhookDeliveries,
  WEBHOOK_RETRY_DELAYS_MS,
} from "../../src/queues/webhook-delivery";
import { callAs, createUser, ORIGIN } from "../orgs/helpers";

const database = useTestDatabase();
const key = crypto.randomBytes(32);
const enqueued: { name: string; data: unknown; jobId?: string }[] = [];
const queue = {
  enqueue: async (name: string, data: unknown, opts?: { jobId?: string }) => {
    enqueued.push({ name, data, ...(opts?.jobId ? { jobId: opts.jobId } : {}) });
    return "job";
  },
};
let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({
    env: loadApiEnv({
      NODE_ENV: "production",
      AUTH_RATE_LIMIT_LOGIN_PER_MINUTE: "1000",
      AUTH_RATE_LIMIT_LOGIN_PER_EMAIL_PER_15_MIN: "1000",
      AUTH_GENERIC_RESPONSE_MIN_MS: "0",
      JWT_ACCESS_SECRET: "test-access-secret-at-least-32-chars-long",
      JWT_REFRESH_SECRET: "test-refresh-secret-at-least-32-chars-long",
      APP_URL: ORIGIN,
      WEB_ORIGIN: ORIGIN,
      WEBHOOK_SECRET_ENCRYPTION_KEY: key.toString("base64"),
    }),
    db: database.db,
    mailer: new TestMailer(),
    logger: false,
    queueClient: queue as never,
  });
  await app.ready();
});
afterAll(async () => {
  await app.close();
});

async function prepare(slug: string) {
  const { db } = database;
  const admin = await createUser(app, db, `${slug}-admin@example.test`);
  const member = await createUser(app, db, `${slug}-member@example.test`);
  const outsider = await createUser(app, db, `${slug}-outsider@example.test`);
  const org = await db.organization.create({ data: { name: "Acme", slug } });
  const other = await db.organization.create({ data: { name: "Other", slug: `${slug}-other` } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: admin.id, role: "ADMIN" },
      { orgId: org.id, userId: member.id, role: "MEMBER" },
      { orgId: other.id, userId: outsider.id, role: "OWNER" },
    ],
  });
  const web = await db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } });
  const created = await callAs(app, admin, "POST", `/api/v1/projects/${web.id}/webhooks`, {
    url: "https://hooks.example.com/testpulse",
    events: ["run.failed"],
  });
  const webhook = created.json<{ data: CreatedWebhook }>().data;
  const testUrl = `/api/v1/projects/${web.id}/webhooks/${webhook.id}/test`;
  return { db, org, admin, member, outsider, web, webhook, testUrl };
}

it("[SC-WH-004] sends a signed test event that only admins can trigger", async () => {
  const { db, org, admin, member, outsider, web, webhook, testUrl } = await prepare("webhook-test-event");
  expect((await callAs(app, member, "POST", testUrl)).statusCode).toBe(403);
  expect((await callAs(app, outsider, "POST", testUrl)).statusCode).toBe(404);

  enqueued.length = 0;
  const response = await callAs(app, admin, "POST", testUrl);
  expect(response.statusCode).toBe(202);
  const { deliveryId, eventId } = response.json<{ data: { deliveryId: string; eventId: string } }>().data;
  const job = { orgId: org.id, projectId: web.id, deliveryId };
  expect(enqueued).toEqual([{ name: "webhook.deliver", data: job, jobId: `webhook.deliver_${deliveryId}_0` }]);

  const sent: WebhookRequest[] = [];
  const send = async (request: WebhookRequest): Promise<WebhookResponse> => {
    sent.push(request);
    return { ok: true, status: 204, latencyMs: 12 };
  };
  const now = new Date();
  expect(await attemptWebhookDelivery(db, { key, send }, job, now)).toBe("delivered");
  expect(await attemptWebhookDelivery(db, { key, send }, job, now)).toBe("skipped");
  expect(sent).toHaveLength(1);

  const [request] = sent as [WebhookRequest];
  expect(request.url).toBe("https://hooks.example.com/testpulse");
  const payload = JSON.parse(request.body) as WebhookEventPayload;
  expect(payload).toMatchObject({
    id: eventId,
    type: "webhook.test",
    data: { projectId: web.id, webhookId: webhook.id },
  });
  expect(request.headers).toMatchObject({
    "x-testpulse-event": "webhook.test",
    "x-testpulse-delivery": deliveryId,
    "x-testpulse-timestamp": String(Math.floor(now.getTime() / 1000)),
  });
  const header = {
    signature: request.headers["x-testpulse-signature"] ?? "",
    timestamp: request.headers["x-testpulse-timestamp"] ?? "",
  };
  expect(verifyWebhookSignature(webhook.secret, header, request.body, Math.floor(now.getTime() / 1000))).toBe(true);

  const row = await db.webhookDelivery.findFirstOrThrow({ where: { id: deliveryId } });
  expect(row).toMatchObject({ status: "SUCCEEDED", attempt: 1, responseCode: 204, latencyMs: 12, error: null });
  expect(row.deliveredAt).toEqual(now);
});

it("[SC-WH-003] retries a failing endpoint with backoff and stops after five attempts", async () => {
  const { db, org, admin, web, testUrl } = await prepare("webhook-retry");
  const { deliveryId } = (await callAs(app, admin, "POST", testUrl)).json<{ data: { deliveryId: string } }>().data;
  const job = { orgId: org.id, projectId: web.id, deliveryId };
  let calls = 0;
  const send = async (): Promise<WebhookResponse> => {
    calls += 1;
    return { ok: false, status: 500, latencyMs: 30, error: "The endpoint answered 500" };
  };

  let now = new Date(Date.now() + 1_000);
  for (let attempt = 1; attempt < MAX_WEBHOOK_ATTEMPTS; attempt += 1) {
    expect(await attemptWebhookDelivery(db, { key, send }, job, now)).toBe("retrying");
    const row = await db.webhookDelivery.findFirstOrThrow({ where: { id: deliveryId } });
    const wait = WEBHOOK_RETRY_DELAYS_MS[attempt - 1] ?? 0;
    expect(row).toMatchObject({ status: "PENDING", attempt, responseCode: 500, error: "The endpoint answered 500" });
    expect(row.nextAttemptAt).toEqual(new Date(now.getTime() + wait));
    // Not due yet: neither the job nor the sweep sends it early.
    expect(await attemptWebhookDelivery(db, { key, send }, job, new Date(now.getTime() + wait - 1))).toBe("skipped");
    enqueued.length = 0;
    await sweepWebhookDeliveries(db, queue, new Date(now.getTime() + wait - 1));
    expect(enqueued.some((entry) => (entry.data as { deliveryId: string }).deliveryId === deliveryId)).toBe(false);
    now = new Date(now.getTime() + wait);
    expect(await sweepWebhookDeliveries(db, queue, now)).toBeGreaterThanOrEqual(1);
    expect(enqueued).toContainEqual({
      name: "webhook.deliver",
      data: job,
      jobId: `webhook.deliver_${deliveryId}_${attempt}`,
    });
  }
  expect(await attemptWebhookDelivery(db, { key, send }, job, now)).toBe("failed");
  expect(calls).toBe(MAX_WEBHOOK_ATTEMPTS);
  const row = await db.webhookDelivery.findFirstOrThrow({ where: { id: deliveryId } });
  expect(row).toMatchObject({ status: "FAILED", attempt: MAX_WEBHOOK_ATTEMPTS, deliveredAt: null });
  expect(await attemptWebhookDelivery(db, { key, send }, job, new Date(now.getTime() + 86_400_000))).toBe("skipped");
});

it("[SC-WH-004] holds deliveries for a turned-off webhook and refuses test events to it", async () => {
  const { db, org, admin, web, webhook, testUrl } = await prepare("webhook-paused");
  const { deliveryId } = (await callAs(app, admin, "POST", testUrl)).json<{ data: { deliveryId: string } }>().data;
  await callAs(app, admin, "PATCH", `/api/v1/projects/${web.id}/webhooks/${webhook.id}`, { active: false });

  const refused = await callAs(app, admin, "POST", testUrl);
  expect(refused.statusCode).toBe(409);
  const send = async (): Promise<WebhookResponse> => ({ ok: true, status: 200, latencyMs: 1 });
  const job = { orgId: org.id, projectId: web.id, deliveryId };
  const later = new Date(Date.now() + 1_000);
  expect(await attemptWebhookDelivery(db, { key, send }, job, later)).toBe("skipped");
  enqueued.length = 0;
  await sweepWebhookDeliveries(db, queue, later);
  expect(enqueued.some((entry) => (entry.data as { deliveryId: string }).deliveryId === deliveryId)).toBe(false);

  // A key that no longer matches records a failed attempt instead of retrying in silence.
  await callAs(app, admin, "PATCH", `/api/v1/projects/${web.id}/webhooks/${webhook.id}`, { active: true });
  const wrongKey = { key: crypto.randomBytes(32), send };
  expect(await attemptWebhookDelivery(db, wrongKey, job, later)).toBe("retrying");
  expect(await db.webhookDelivery.findFirstOrThrow({ where: { id: deliveryId } })).toMatchObject({
    attempt: 1,
    error: "The signing secret could not be decrypted; rotate the secret",
  });
});
