import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: "example.spec.ts",
  outputDir: process.env.REPORTER_FIXTURE_OUTPUT,
  workers: 1,
  retries: 1,
  timeout: 10_000,
  globalTimeout: 25_000,
  projects: [{ name: "api-only" }],
  reporter: [
    ["line"],
    [fileURLToPath(new URL("../../src/playwright.ts", import.meta.url)), { finalFlushTimeoutMs: 3500 }],
  ],
});
