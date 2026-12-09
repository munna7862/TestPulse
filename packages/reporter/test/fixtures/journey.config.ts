import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: "journey.fixture.ts",
  outputDir: process.env.REPORTER_FIXTURE_OUTPUT,
  workers: 1,
  retries: 0,
  timeout: 25_000,
  globalTimeout: 35_000,
  reporter: [
    ["list"],
    [fileURLToPath(new URL("../../dist/playwright.js", import.meta.url)), { finalFlushTimeoutMs: 8000 }],
  ],
});
