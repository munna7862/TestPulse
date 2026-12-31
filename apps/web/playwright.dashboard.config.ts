import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

export default defineConfig({
  ...base,
  testMatch: "**/dashboard-stream.spec.ts",
  testIgnore: [],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  use: { ...base.use, trace: "off", screenshot: "off", video: "off" },
});
