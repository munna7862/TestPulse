/**
 * Standalone worker process entry (paid deployment profile: `npm run start:worker`).
 * Kept separate from worker.ts so bundling the library into server.js never starts a second set of workers.
 * `backfill-daily-metrics --from YYYY-MM-DD --to YYYY-MM-DD [--org <id> --project <id>]` instead rebuilds daily
 * metrics for that range with the same database client and exits (P08-S01 task 6; `npm run backfill:daily-metrics`).
 */
import { existsSync } from "node:fs";
import { createPrismaClient } from "@testpulse/db";
import { pino } from "pino";
import { loadApiEnv } from "./env";
import { LOG_REDACT_PATHS } from "./log-redaction";
import { parseBackfillArgs, rebuildDailyMetrics } from "./queues/daily-metrics";
import { notificationEmailDeps } from "./queues/notification-email";
import { webhookEncryptionKey } from "./lib/secret-box";
import { startWorkers } from "./worker";

if (process.env.NODE_ENV !== "production" && existsSync(".env")) {
  process.loadEnvFile(".env");
}

const env = loadApiEnv();
const db = env.DATABASE_URL ? createPrismaClient(env.DATABASE_URL) : undefined;
const log = pino({ level: env.LOG_LEVEL, redact: { paths: LOG_REDACT_PATHS, censor: "[REDACTED]" } });

if (process.argv[2] === "backfill-daily-metrics") {
  const request = parseBackfillArgs(process.argv.slice(3));
  if (!db) throw new Error("DATABASE_URL is required for the daily metric backfill.");
  try {
    const summary = await rebuildDailyMetrics(db, request.days, request.target);
    log.info({ ...summary, from: request.days[0], to: request.days.at(-1) }, "daily metric backfill finished");
  } finally {
    await db.$disconnect();
  }
  process.exit(0);
}
const handle = await startWorkers({
  log,
  redisUrl: env.REDIS_URL,
  notificationEmail: notificationEmailDeps(env),
  webhookKey: webhookEncryptionKey(env),
  ...(db ? { db } : {}),
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info({ signal }, "worker shutting down");
  try {
    await handle.close();
    await db?.$disconnect();
    process.exit(0);
  } catch (error) {
    log.error({ err: error }, "error during worker shutdown");
    process.exit(1);
  }
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
