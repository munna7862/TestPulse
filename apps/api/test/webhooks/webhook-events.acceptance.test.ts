import crypto from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import type { CreatedWebhook, Webhook, WebhookDelivery } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { TestMailer } from "../../src/lib/mailer";
import { webhookEventId } from "../../src/modules/webhooks/webhook-events";
import type { WebhookResponse } from "../../src/modules/webhooks/webhook-sender";
import { receiveQuarantineLifecycleEvent } from "../../src/queues/quarantine-lifecycle-delivery";
import { receiveRunCompletionEvent } from "../../src/queues/run-completion";
import {
  attemptWebhookDelivery,
  cleanUpWebhookDeliveries,
  WEBHOOK_DISABLE_AFTER_FAILURES,
} from "../../src/queues/webhook-delivery";
import { callAs, createUser, ORIGIN } from "../orgs/helpers";

const database = useTestDatabase();
const key = crypto.randomBytes(32);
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
  const org = await db.organization.create({ data: { name: "Acme", slug } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: admin.id, role: "ADMIN" },
      { orgId: org.id, userId: member.id, role: "MEMBER" },
    ],
  });
  const project = await db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } });
  const create = async (url: string, events: string[], active = true) =>
    (await callAs(app, admin, "POST", `/api/v1/projects/${project.id}/webhooks`, { url, events, active })).json<{
      data: CreatedWebhook;
    }>().data;
  return { db, org, admin, member, project, create };
}

async function failedRun(projectId: string) {
  const finishedAt = new Date("2026-12-12T06:00:00Z");
  return database.db.testRun.create({
    data: {
      projectId,
      runNumber: 7,
      externalRunId: "ci:7",
      branch: "main",
      commitSha: "abcdef0",
      ciProvider: "github",
      runner: "playwright",
      reporterVersion: "1",
      shardTotal: 1,
      shardsCompleted: 1,
      status: "FAILED",
      totalCount: 10,
      passedCount: 8,
      failedCount: 2,
      startedAt: new Date("2026-12-12T05:55:00Z"),
      finishedAt,
      lastActivityAt: finishedAt,
      completionDispatchPending: true,
      completionDomainEvent: "FAILED",
    },
  });
}

it("[SC-WH-002] queues an event only for active webhooks subscribed to it, once", async () => {
  const { db, org, admin, project, create } = await prepare("webhook-fanout");
  const runHook = await create("https://hooks.example.com/runs", ["run.failed"]);
  const quarantineHook = await create("https://hooks.example.com/quarantine", ["quarantine.created"]);
  await create("https://hooks.example.com/paused", ["run.failed"], false);
  const run = await failedRun(project.id);
  const job = { orgId: org.id, projectId: project.id, runId: run.id };

  await receiveRunCompletionEvent(db, job, "FAILED", new Date());
  await receiveRunCompletionEvent(db, job, "FAILED", new Date());
  const deliveries = await db.webhookDelivery.findMany({ where: { projectId: project.id } });
  expect(deliveries).toHaveLength(1);
  const [delivery] = deliveries;
  expect(delivery).toMatchObject({ webhookId: runHook.id, eventType: "run.failed", status: "PENDING" });
  expect(delivery?.eventId).toBe(webhookEventId("run.failed", run.id));
  expect(delivery?.payload).toMatchObject({
    id: delivery?.eventId,
    type: "run.failed",
    createdAt: "2026-12-12T06:00:00.000Z",
    data: { runId: run.id, runNumber: 7, status: "FAILED", total: 10, failed: 2 },
  });

  // A quarantine opened on a test reaches only the quarantine webhook, without its reason.
  const suite = await db.testSuite.create({ data: { projectId: project.id, name: "checkout", filePath: "a.spec.ts" } });
  const testCase = await db.testCase.create({
    data: {
      projectId: project.id,
      suiteId: suite.id,
      identifier: "pay",
      title: "can pay",
      titlePath: ["checkout", "can pay"],
      lastStatus: "FAILED",
      lastSeenAt: new Date(),
    },
  });
  const record = await db.quarantineRecord.create({
    data: {
      projectId: project.id,
      testCaseId: testCase.id,
      createdById: admin.id,
      reason: "private reason",
      slaDueAt: new Date("2026-12-26T00:00:00Z"),
    },
  });
  const transition = await db.quarantineTransition.create({
    data: { projectId: project.id, quarantineId: record.id, toStatus: "ACTIVE", actorUserId: admin.id },
  });
  await receiveQuarantineLifecycleEvent(
    db,
    { orgId: org.id, projectId: project.id, eventId: transition.id },
    "quarantine.created",
    new Date(),
  );
  const quarantineDelivery = await db.webhookDelivery.findFirstOrThrow({ where: { webhookId: quarantineHook.id } });
  expect(quarantineDelivery.payload).toMatchObject({
    type: "quarantine.created",
    data: { quarantineId: record.id, testCaseId: testCase.id, testTitle: "can pay", status: "ACTIVE" },
  });
  expect(JSON.stringify(quarantineDelivery.payload)).not.toContain("private reason");
});

it("[SC-WH-003] turns a webhook off after 20 failed attempts in a row and tells the admins", async () => {
  const { db, org, admin, member, project, create } = await prepare("webhook-disable");
  const hook = await create("https://hooks.example.com/down", ["run.failed"]);
  const send = async (): Promise<WebhookResponse> => ({ ok: false, status: 503, latencyMs: 5, error: "down" });
  const sendOk = async (): Promise<WebhookResponse> => ({ ok: true, status: 200, latencyMs: 5 });
  const deliver = async (sender: typeof send) => {
    const delivery = await db.webhookDelivery.create({
      data: {
        projectId: project.id,
        webhookId: hook.id,
        eventId: crypto.randomUUID(),
        eventType: "run.failed",
        payload: { id: "x" },
      },
    });
    const job = { orgId: org.id, projectId: project.id, deliveryId: delivery.id };
    return attemptWebhookDelivery(db, { key, send: sender }, job, new Date(Date.now() + 1_000));
  };

  for (let i = 1; i < WEBHOOK_DISABLE_AFTER_FAILURES; i += 1) await deliver(send);
  // A delivered attempt starts the count again.
  await deliver(sendOk);
  expect(await db.webhook.findFirstOrThrow({ where: { id: hook.id } })).toMatchObject({
    active: true,
    consecutiveFailures: 0,
  });
  for (let i = 1; i <= WEBHOOK_DISABLE_AFTER_FAILURES; i += 1) await deliver(send);
  expect(await db.webhook.findFirstOrThrow({ where: { id: hook.id } })).toMatchObject({
    active: false,
    consecutiveFailures: WEBHOOK_DISABLE_AFTER_FAILURES,
  });
  const notified = await db.notification.findMany({ where: { projectId: project.id, type: "webhook.disabled" } });
  expect(notified.map((row) => row.userId)).toEqual([admin.id]);
  expect(notified[0]?.body).toContain("hooks.example.com");
  expect(notified.some((row) => row.userId === member.id)).toBe(false);

  const enabled = await callAs(app, admin, "PATCH", `/api/v1/projects/${project.id}/webhooks/${hook.id}`, {
    active: true,
  });
  expect(enabled.json<{ data: Webhook }>().data.active).toBe(true);
  expect((await db.webhook.findFirstOrThrow({ where: { id: hook.id } })).consecutiveFailures).toBe(0);
});

it("[SC-WH-004] lists deliveries newest first for admins, redelivers finished ones and keeps 30 days", async () => {
  const { db, org, admin, member, project, create } = await prepare("webhook-log");
  const hook = await create("https://hooks.example.com/log", ["run.failed"]);
  const logUrl = `/api/v1/projects/${project.id}/webhooks/${hook.id}/deliveries`;
  const rows = [];
  for (let i = 0; i < 3; i += 1) {
    rows.push(
      await db.webhookDelivery.create({
        data: {
          projectId: project.id,
          webhookId: hook.id,
          eventId: crypto.randomUUID(),
          eventType: "run.failed",
          payload: { id: `e${i}` },
          status: i === 0 ? "FAILED" : "PENDING",
          attempt: i === 0 ? 5 : 0,
          responseCode: i === 0 ? 500 : null,
          createdAt: new Date(Date.now() - (3 - i) * 60_000),
        },
      }),
    );
  }

  expect((await callAs(app, member, "GET", logUrl)).statusCode).toBe(403);
  const first = await callAs(app, admin, "GET", `${logUrl}?limit=2`);
  expect(first.statusCode).toBe(200);
  const page = first.json<{ data: WebhookDelivery[]; meta: { cursor: string | null } }>();
  expect(page.data.map((row) => row.id)).toEqual([rows[2]?.id, rows[1]?.id]);
  expect(page.data[0]?.nextAttemptAt).not.toBeNull();
  const second = (await callAs(app, admin, "GET", `${logUrl}?limit=2&cursor=${page.meta.cursor}`)).json<{
    data: WebhookDelivery[];
    meta: { cursor: string | null };
  }>();
  expect(second.data).toEqual([
    expect.objectContaining({ id: rows[0]?.id, status: "FAILED", attempts: 5, responseCode: 500, nextAttemptAt: null }),
  ]);
  expect(second.meta.cursor).toBeNull();
  expect((await callAs(app, admin, "GET", `${logUrl}?cursor=not!valid`)).statusCode).toBe(400);

  const redeliverUrl = (id: string) => `${logUrl}/${id}/redeliver`;
  expect((await callAs(app, member, "POST", redeliverUrl(rows[0]?.id ?? ""))).statusCode).toBe(403);
  expect((await callAs(app, admin, "POST", redeliverUrl(rows[1]?.id ?? ""))).statusCode).toBe(409);
  expect((await callAs(app, admin, "POST", redeliverUrl(crypto.randomUUID()))).statusCode).toBe(404);
  const redelivered = await callAs(app, admin, "POST", redeliverUrl(rows[0]?.id ?? ""));
  expect(redelivered.statusCode).toBe(202);
  expect(redelivered.json<{ data: WebhookDelivery }>().data).toMatchObject({ status: "PENDING", attempts: 0 });
  const sent: string[] = [];
  const job = { orgId: org.id, projectId: project.id, deliveryId: rows[0]?.id ?? "" };
  const send = async (request: { body: string }): Promise<WebhookResponse> => {
    sent.push(request.body);
    return { ok: true, status: 200, latencyMs: 3 };
  };
  expect(await attemptWebhookDelivery(db, { key, send }, job, new Date(Date.now() + 1_000))).toBe("delivered");
  expect(sent).toEqual([JSON.stringify({ id: "e0" })]);

  await db.webhookDelivery.updateMany({
    where: { id: rows[1]?.id },
    data: { createdAt: new Date(Date.now() - 31 * 86_400_000) },
  });
  await cleanUpWebhookDeliveries(db, new Date());
  expect(await db.webhookDelivery.count({ where: { webhookId: hook.id } })).toBe(2);
});
