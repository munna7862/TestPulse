import { join } from "node:path";
import { expect, it } from "vitest";
import { ingestConfig, playwrightRoot, playwrightRun } from "../src/config";

it("[SC-REP-004] preserves the GitHub run ID across shards and honors an override", () => {
  const env = {
    GITHUB_ACTIONS: "true",
    GITHUB_RUN_ID: "123",
    GITHUB_RUN_ATTEMPT: "2",
    GITHUB_REF_NAME: "main",
    GITHUB_SHA: "abcdef0",
  };
  const first = playwrightRun({}, env, { current: 1, total: 2 }, 4, "1.63.0");
  const second = playwrightRun({}, env, { current: 2, total: 2 }, 7, "1.63.0");
  expect(first).toMatchObject({ externalRunId: "github:123:2", expectedTestCount: 4, shardIndex: 1, shardTotal: 2 });
  expect(second).toMatchObject({
    externalRunId: first.externalRunId,
    expectedTestCount: 7,
    shardIndex: 2,
    shardTotal: 2,
  });
  expect(playwrightRun({ runId: "override" }, env, null, 0, "1.63.0").externalRunId).toBe("override");
});

it("[SC-REP-004] gives independent local runs distinct identifiers", () => {
  const first = playwrightRun({}, {}, null, 0, "1.63.0");
  const second = playwrightRun({}, {}, null, 0, "1.63.0");
  expect(first.externalRunId).not.toBe(second.externalRunId);
  expect(first.ciProvider).toBe("local");
});

it("[SC-REP-001] resolves test paths from the config directory independently of testDir", () => {
  const repo = import.meta.dirname;
  const configDir = join(repo, "ci");
  const config = { configFile: join(configDir, "playwright.config.ts"), rootDir: join(repo, "tests") };
  expect(playwrightRoot(config)).toBe(configDir);
  expect(playwrightRoot(config, "..")).toBe(repo);
});

it("[SC-REP-008] disables an incomplete configuration and resolves configured options", () => {
  expect(ingestConfig({}, { TESTPULSE_API_URL: "https://example.test" })).toBeUndefined();
  expect(ingestConfig({}, { TESTPULSE_API_KEY: "test-key" })).toBeUndefined();
  expect(
    ingestConfig({ apiKey: "test-key", apiUrl: "https://example.test" }, { TESTPULSE_DISABLED: "1" }),
  ).toBeUndefined();
  expect(ingestConfig({ apiKey: "test-key", apiUrl: "https://example.test" }, {})).toEqual({
    apiKey: "test-key",
    runsUrl: "https://example.test/api/v1/ingest/runs",
    finalFlushTimeoutMs: 30_000,
  });
  expect(() => ingestConfig({ apiKey: "test-key", apiUrl: "http://example.test" }, {})).toThrow(
    "Invalid ingestion URL",
  );
  expect(ingestConfig({ apiKey: "test-key", apiUrl: "http://[::1]:4000" }, {})?.runsUrl).toBe(
    "http://[::1]:4000/api/v1/ingest/runs",
  );
});
