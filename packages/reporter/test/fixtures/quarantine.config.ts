import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

const mode = process.env.REPORTER_FIXTURE_QUARANTINE_MODE;

export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: "quarantine.spec.ts",
  outputDir: process.env.REPORTER_FIXTURE_OUTPUT,
  workers: 1,
  retries: 0,
  timeout: 10_000,
  globalTimeout: 25_000,
  projects: [{ name: "api-only" }],
  reporter: [
    ["line"],
    [
      fileURLToPath(new URL("../../src/playwright.ts", import.meta.url)),
      { finalFlushTimeoutMs: 3500, ...(mode === "non-blocking" ? { quarantineMode: mode } : {}) },
    ],
  ],
});
