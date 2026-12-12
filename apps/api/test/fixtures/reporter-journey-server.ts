import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@testpulse/db";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import type { Mailer } from "../../src/lib/mailer/types";
import { createRedis } from "../../src/lib/redis";
import { RedisRateLimitStore } from "../../src/modules/auth/rate-limiter";
import { createProjectRoomAccess, resolveProjectRoomVersion } from "../../src/plugins/tenant-context";
import { createVersionedRealtimePublisher } from "../../src/realtime/publisher";
import { createRealtimeAdapterClient, registerRedisRealtimeGateway } from "../../src/realtime/redis-gateway";
import { RealtimeTicketStore } from "../../src/realtime/ticket-store";
import { sweepAnnotationMentionEvents } from "../../src/queues/annotation-mention-delivery";
import { sweepFlakyStateChanges } from "../../src/queues/flaky-state-delivery";
import { sweepNotificationEmails } from "../../src/queues/notification-email";
import { applyQuarantineSlaMarkers, sweepQuarantineSlaEvents } from "../../src/queues/quarantine-sla";
import { createQueueClient } from "../../src/queues/registry";
import { sweepFlakyAnalyses } from "../../src/queues/run-completion";
import { startWorkers } from "../../src/worker";

// Test-only API process: equivalent ingress/authorization/realtime wiring with an IPC mailbox.
// No test route or alternate verification path is registered in the application.
function fixtureUrl(value: string | undefined, schemes: string[]): URL {
  const url = new URL(value ?? "invalid");
  if (!["localhost", "127.0.0.1"].includes(url.hostname) || !schemes.includes(url.protocol)) {
    throw new Error("The reporter journey requires loopback test services");
  }
  return url;
}

if (process.env.NODE_ENV !== "test" || !process.send) {
  throw new Error("The reporter journey server is only available to the isolated E2E test");
}
const send = process.send.bind(process);
process.once("disconnect", () => process.exit(0));
const env = loadApiEnv();
const database = fixtureUrl(env.DATABASE_URL, ["postgresql:", "postgres:"]);
if (database.pathname !== "/testpulse_test" || database.search || database.hash) {
  throw new Error("The reporter journey requires the disposable testpulse_test database");
}
const redisUrl = fixtureUrl(env.REDIS_URL, ["redis:"]).href;
fixtureUrl(env.WEB_ORIGIN, ["http:"]);
const db = createPrismaClient(database.href);
const redis = createRedis(redisUrl, { failFast: true });
await redis.connect();

const producerRedis = createRedis(redisUrl, { failFast: true });
await producerRedis.connect();
const prefix = `reporter-journey-${randomUUID()}`;
const queueClient = createQueueClient(producerRedis, prefix);
const tickets = new RealtimeTicketStore(redis);
const mailer: Mailer = {
  async sendVerificationEmail({ to, token }) {
    send({ kind: "verification", to, token });
  },
  async sendPasswordResetEmail() {
    throw new Error("Reset mail does not belong to this scenario");
  },
  async sendInvitationEmail({ to, token }) {
    send({ kind: "invitation", to, token });
  },
  async sendNotificationEmail({ to, subject, body, actionUrl, idempotencyKey }) {
    // This test transport never uses a provider. Only disposable recipients
    // and loopback links are allowed; do not send signed unsubscribe tokens.
    if (
      !/^journey-(owner|viewer)-[0-9a-f-]{36}@example\.test$/u.test(to) ||
      new URL(actionUrl).origin !== env.WEB_ORIGIN
    ) {
      throw new Error("Notification outside the isolated reporter fixture");
    }
    send({ kind: "notification-email", to, subject, body, actionUrl, idempotencyKey });
  },
};
const app = await buildApp({
  env,
  db,
  logger: false,
  queueClient,
  rateLimitStore: new RedisRateLimitStore(redis),
  realtimeTickets: tickets,
  realtimePublisher: createVersionedRealtimePublisher(redis.publish.bind(redis), (orgId, projectId) =>
    resolveProjectRoomVersion(db, orgId, projectId),
  ),
  mailer,
});
registerRedisRealtimeGateway(app, {
  webOrigin: env.WEB_ORIGIN,
  tickets,
  publisher: createRealtimeAdapterClient(redisUrl),
  subscriber: createRealtimeAdapterClient(redisUrl),
  projectAccess: createProjectRoomAccess(db),
});
let workerNow: Date | undefined;
await startWorkers({
  log: app.log,
  redisUrl,
  db,
  prefix,
  now: () => workerNow ?? new Date(),
  notificationEmail: { mailer, appUrl: env.WEB_ORIGIN, unsubscribeSecret: randomUUID() },
});
// Only the test parent can request deterministic sweeps on the isolated data;
// production scheduling and the real BullMQ processors remain unchanged.
let sweeping = false;
process.on("message", (message: unknown) => {
  if (sweeping || !message || typeof message !== "object" || !("kind" in message)) return;
  const flaky = message.kind === "sweep-flaky";
  const sla = message.kind === "sweep-sla";
  const notifications = message.kind === "sweep-notifications";
  if (!flaky && !sla && !notifications) return;
  let sweepAt: Date | undefined;
  if (sla) {
    if (!("at" in message) || typeof message.at !== "string") return;
    const date = new Date(message.at);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== message.at) return;
    sweepAt = date;
  }
  const receipt = flaky ? "flaky-sweep" : sla ? "sla-sweep" : "notification-sweep";
  sweeping = true;
  void (async () => {
    try {
      if (sweepAt) {
        workerNow = sweepAt;
        await applyQuarantineSlaMarkers(db, sweepAt);
        await sweepQuarantineSlaEvents(db, queueClient);
      } else if (notifications) {
        await sweepAnnotationMentionEvents(db, queueClient);
        // PostgreSQL records notification creation in wall time. The simulated
        // SLA clock is intentionally not the email sweep's 24h window.
        const pending = await sweepNotificationEmails(db, queueClient, new Date());
        send({ kind: receipt, ok: true, pending });
        return;
      } else {
        await sweepFlakyAnalyses(db, queueClient);
        await sweepFlakyStateChanges(db, queueClient);
      }
      send({ kind: receipt, ok: true });
    } catch {
      send({ kind: receipt, ok: false });
    } finally {
      sweeping = false;
    }
  })();
});
await app.listen({ host: env.HOST, port: env.PORT });
send({ kind: "ready" });
