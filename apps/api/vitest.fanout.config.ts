import { defineConfig } from "vitest/config";

// Redis Pub/Sub crosses logical database numbers. Require an explicit local instance.
if (!/^redis:\/\/127\.0\.0\.1:\d{1,5}$/.test(process.env.FANOUT_REDIS_URL ?? ""))
  throw new Error("Set FANOUT_REDIS_URL to a disposable redis://127.0.0.1:PORT instance.");
const database = process.env.DATABASE_URL_TEST;
if (database) {
  const parsed = URL.parse(database);
  if (
    !parsed ||
    !["postgres:", "postgresql:"].includes(parsed.protocol) ||
    !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname) ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error("Use a disposable loopback PostgreSQL URL without options or leave DATABASE_URL_TEST unset.");
  }
}

export default defineConfig({
  test: {
    globalSetup: ["../../packages/db/test/global-setup.ts"],
    include: ["test/realtime/ingest-fanout.ts"],
    testTimeout: 180_000,
    hookTimeout: 120_000,
  },
});
