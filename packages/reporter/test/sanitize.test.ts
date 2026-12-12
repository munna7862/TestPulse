import type { FullConfig, Suite, TestCase, TestResult } from "@playwright/test/reporter";
import { afterEach, expect, it, vi } from "vitest";
import TestPulseReporter from "../src/playwright";
import { clean, REDACTED, redactSecrets } from "../src/sanitize";
import { ReporterSession } from "../src/session";

// Built at runtime so secret scanners don't flag the fixtures.
const githubToken = ["ghp", "_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("");
const fineGrainedToken = ["github", "_pat_", "11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz"].join("");
const awsKey = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
const slackToken = ["xoxb", "-", "1234567890-abcdefghijkl"].join("");
const jwt = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"].join(
  ".",
);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("[SC-REP-009] redacts common secret patterns and keeps the surrounding text", () => {
  const text = [
    `push failed with ${githubToken}`,
    `token=${fineGrainedToken}`,
    `aws ${awsKey} slack ${slackToken}`,
    `Authorization: Bearer ${jwt}`,
    "postgres://app:s3cr3t-pass@db.example.com:5432/app",
    "ordinary words, a sha 0123456789abcdef and ghp_short stay",
  ].join("\n");
  const redacted = redactSecrets(text);
  for (const secret of [githubToken, fineGrainedToken, awsKey, slackToken, jwt, "s3cr3t-pass"]) {
    expect(redacted).not.toContain(secret);
  }
  expect(redacted).toContain(`push failed with ${REDACTED}`);
  expect(redacted).toContain(`Authorization: Bearer ${REDACTED}`);
  expect(redacted).toContain(`postgres://app:${REDACTED}@db.example.com:5432/app`);
  expect(redacted).toContain("ordinary words, a sha 0123456789abcdef and ghp_short stay");
});

it("[SC-REP-009] truncates by UTF-8 bytes and strips ANSI codes", () => {
  const colored = `\u001b[31m${"é".repeat(3000)}\u001b[0m`;
  const cleaned = clean(colored, 4096);
  expect(cleaned).not.toContain("\u001b");
  expect(Buffer.byteLength(cleaned)).toBeLessThanOrEqual(4096);
  expect(cleaned).toBe("é".repeat(2048));
});

function fixtures(message: string) {
  const rootDir = "/repo";
  const config = { configFile: `${rootDir}/playwright.config.ts`, rootDir, shard: null, version: "1.63.0" };
  const suite = { allTests: () => [] };
  const test = {
    expectedStatus: "passed",
    retries: 0,
    parent: { project: () => ({ name: "chromium" }) },
    location: { file: `${rootDir}/tests/login.spec.ts` },
    titlePath: () => ["", "chromium", "login.spec.ts", "signs in"],
  };
  const result = {
    status: "failed",
    retry: 0,
    duration: 12,
    errors: [{ message, stack: `Error: ${message}\n    at x` }],
  };
  return {
    config: config as unknown as FullConfig,
    suite: suite as unknown as Suite,
    test: test as unknown as TestCase,
    result: result as unknown as TestResult,
  };
}

async function reportedError(options: { redactSecrets?: boolean }, message: string) {
  vi.stubEnv("TESTPULSE_API_KEY", "test-key");
  vi.stubEnv("TESTPULSE_API_URL", "https://api.example.test");
  vi.stubGlobal("fetch", () => new Promise<Response>(() => undefined));
  const add = vi.spyOn(ReporterSession.prototype, "add").mockImplementation(() => undefined);
  const reporter = new TestPulseReporter(options);
  const { config, suite, test, result } = fixtures(message);
  reporter.onBegin(config, suite);
  reporter.onTestEnd(test, result);
  await Promise.resolve();
  expect(add).toHaveBeenCalledTimes(1);
  return add.mock.calls[0]?.[0];
}

it("[SC-REP-009] sends a 100 KB error message truncated, without ANSI, and redacted only when enabled", async () => {
  const message = `\u001b[1m${githubToken}\u001b[22m ${"x".repeat(100_000)}`;
  const redacted = await reportedError({ redactSecrets: true }, message);
  expect(redacted?.errorMessage?.startsWith(`${REDACTED} xxx`)).toBe(true);
  expect(Buffer.byteLength(redacted?.errorMessage ?? "")).toBeLessThanOrEqual(4096);
  expect(redacted?.stackTrace).not.toContain(githubToken);
  expect(Buffer.byteLength(redacted?.stackTrace ?? "")).toBeLessThanOrEqual(32_768);

  vi.restoreAllMocks();
  const plain = await reportedError({}, message);
  expect(plain?.errorMessage?.startsWith(githubToken)).toBe(true);
  expect(plain?.errorMessage).not.toContain("\u001b");
});
