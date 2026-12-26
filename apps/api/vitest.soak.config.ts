import { defineConfig } from "vitest/config";

/**
 * Long realtime soak tests against REAL Redis and PostgreSQL (SC-PERF-003). They take about ten minutes, so they
 * run in the Realtime soak workflow (weekly and on demand), not in the PR quality gate.
 */
if (!process.env.REDIS_URL) throw new Error("REDIS_URL must be set for the soak suite (test:soak).");

export default defineConfig({
  test: {
    globalSetup: ["../../packages/db/test/global-setup.ts"],
    include: ["test/**/*.soak.test.ts"],
    testTimeout: 30 * 60_000,
    hookTimeout: 120_000,
  },
});
