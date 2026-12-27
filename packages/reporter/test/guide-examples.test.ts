import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { z } from "zod";
import { ingestConfig, playwrightRun } from "../src/config";

const docs = join(import.meta.dirname, "../../../docs");
const fixture = "packages/reporter/test/fixtures/playwright.config.ts";

it("[SC-GTM-003] keeps both shell examples aligned with the checked-in retry fixture", () => {
  const text = readFileSync(join(docs, "quickstart.md"), "utf8");
  expect(text.split("npx playwright test --config " + fixture)).toHaveLength(3);
  expect(readFileSync(join(docs, "..", fixture), "utf8")).toContain('testMatch: "example.spec.ts"');
  const url = text.match(/^export TESTPULSE_API_URL=(\S+)$/m)?.[1];
  expect(ingestConfig({}, { TESTPULSE_API_URL: url, TESTPULSE_API_KEY: "synthetic" })?.runsUrl).toBe(
    "http://127.0.0.1:4000/api/v1/ingest/runs",
  );
});

it.each([
  ["gitlab", "gitlab:301"],
  ["jenkins", "jenkins:shop/e2e:42"],
] as const)("[SC-GTM-003] %s metadata selects the same run for each documented shard", (provider, expectedId) => {
  const text = readFileSync(join(docs, "integrations", provider + ".md"), "utf8");
  const sample = text.match(/```json\n([^\n]+)\n```/)?.[1];
  if (!sample) throw new Error("Missing CI metadata example");
  const env = z.record(z.string(), z.string()).parse(JSON.parse(sample));
  expect(env.TESTPULSE_RUN_ID).toBeUndefined();
  expect(env.TESTPULSE_API_KEY).toBeUndefined();
  for (const current of [1, 2]) {
    expect(playwrightRun({}, env, { current, total: 2 }, 3, "1.63.0")).toMatchObject({
      ciProvider: provider,
      externalRunId: expectedId,
      branch: "main",
      commitSha: "abcdef0",
      shardIndex: current,
      shardTotal: 2,
    });
  }
});
