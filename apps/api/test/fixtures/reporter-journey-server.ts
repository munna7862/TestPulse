import { createPrismaClient } from "@testpulse/db";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { createRedis } from "../../src/lib/redis";
import { RedisRateLimitStore } from "../../src/modules/auth/rate-limiter";
import { createProjectRoomAccess, resolveProjectRoomVersion } from "../../src/plugins/tenant-context";
import { createVersionedRealtimePublisher } from "../../src/realtime/publisher";
import { createRealtimeAdapterClient, registerRedisRealtimeGateway } from "../../src/realtime/redis-gateway";
import { RealtimeTicketStore } from "../../src/realtime/ticket-store";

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

const tickets = new RealtimeTicketStore(redis);
const app = await buildApp({
  env,
  db,
  logger: false,
  rateLimitStore: new RedisRateLimitStore(redis),
  realtimeTickets: tickets,
  realtimePublisher: createVersionedRealtimePublisher(redis.publish.bind(redis), (orgId, projectId) =>
    resolveProjectRoomVersion(db, orgId, projectId),
  ),
  mailer: {
    async sendVerificationEmail({ to, token }) {
      send({ kind: "verification", to, token });
    },
    async sendPasswordResetEmail() {
      throw new Error("Reset mail does not belong to this scenario");
    },
    async sendInvitationEmail({ to, token }) {
      send({ kind: "invitation", to, token });
    },
    async sendNotificationEmail() {
      // The journey server runs no workers, so notification email is never sent here.
    },
  },
});
registerRedisRealtimeGateway(app, {
  webOrigin: env.WEB_ORIGIN,
  tickets,
  publisher: createRealtimeAdapterClient(redisUrl),
  subscriber: createRealtimeAdapterClient(redisUrl),
  projectAccess: createProjectRoomAccess(db),
});
await app.listen({ host: env.HOST, port: env.PORT });
send({ kind: "ready" });
