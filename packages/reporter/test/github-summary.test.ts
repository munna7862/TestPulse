import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUN_SUMMARY_LIST_LIMIT, type RunSummary } from "@testpulse/shared";
import { afterEach, expect, it, vi } from "vitest";
import { jobSummaryPath, playwrightRun } from "../src/config";
import { renderJobSummary, writeJobSummary } from "../src/github/job-summary";
import { ReporterSession } from "../src/session";

const runId = "01950000-0000-7000-8000-000000000031";
const endpoint = "http://127.0.0.1:4000/api/v1/ingest/runs";
const config = { apiKey: "test-key", runsUrl: endpoint, finalFlushTimeoutMs: 1000 };
const app = "https://testpulse.example/o/acme/p/web";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function test(title: string, filePath = "tests/checkout.spec.ts", id = "1") {
  return { title, filePath, testCaseUrl: `${app}/tests/${id}` };
}

function summary(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    runId,
    runNumber: 12,
    status: "FAILED",
    counters: { total: 7, passed: 1, failed: 4, skipped: 1, flaky: 1, quarantinedFailed: 1 },
    durationMs: 90_000,
    newFailures: [test("pays by card")],
    quarantinedFailures: [test("known issue", "tests/cart.spec.ts", "2")],
    flaky: [test("retried", "tests/login.spec.ts", "3")],
    dashboardUrl: `${app}/runs/12`,
    ...overrides,
  };
}

async function tempFile() {
  const dir = await mkdtemp(join(tmpdir(), "testpulse-summary-"));
  return { dir, path: join(dir, "step-summary.md") };
}

it("[SC-GH-001] fetches the run summary after completion and appends it to the job summary file", async () => {
  const requests: Array<{ url: string; method: string | undefined; authorization: string | null }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, options) => {
      if (typeof input !== "string") throw new Error("Expected the reporter to pass a URL string");
      requests.push({
        url: input,
        method: options?.method,
        authorization: new Headers(options?.headers).get("authorization"),
      });
      if (input === endpoint) {
        return Response.json({
          success: true,
          data: { runId, runNumber: 12, created: true, dashboardUrl: `${app}/runs/12` },
        });
      }
      if (input.endsWith("/summary")) return Response.json({ success: true, data: summary() });
      return new Response(null, { status: 204 });
    }),
  );
  const { dir, path } = await tempFile();
  try {
    const session = new ReporterSession(config, playwrightRun({}, {}, null, 1, "1.63.0"));
    session.add({
      filePath: "tests/checkout.spec.ts",
      titlePath: ["pays by card"],
      status: "failed",
      retryCount: 0,
      durationMs: 5,
    });
    const completed = await session.finish("failed");
    expect(completed).toBe(runId);
    await writeJobSummary(path, () => session.summary(runId));

    expect(requests.at(-2)?.url).toBe(`${endpoint}/${runId}/complete`);
    expect(requests.at(-1)).toEqual({
      url: `${endpoint}/${runId}/summary`,
      method: undefined,
      authorization: "Bearer test-key",
    });
    const markdown = await readFile(path, "utf8");
    expect(markdown).toContain("### TestPulse run #12: Failed");
    expect(markdown).toContain("| 7 | 1 | 4 | 1 | 1 | 1 |");
    expect(markdown).toContain("Duration: 1m 30s");
    expect(markdown).toContain(
      `#### New failures (1)\n\n- [pays by card](${app}/tests/1) in tests/checkout\\.spec\\.ts`,
    );
    expect(markdown).toContain("#### Quarantined failures (1)");
    expect(markdown).toContain("#### Flaky tests (1)");
    expect(markdown).toContain(`[Open the run in TestPulse](${app}/runs/12)`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("[SC-GH-001] renders suite text as plain text and marks capped lists", () => {
  const capped = Array.from({ length: RUN_SUMMARY_LIST_LIMIT }, (_, i) => test(`case ${i}`));
  const markdown = renderJobSummary(
    summary({
      status: "RUNNING",
      durationMs: undefined,
      newFailures: [test("<img src=x onerror=alert(1)> [link](https://evil.example) | *bold*\nnext", "a/b_c.spec.ts")],
      quarantinedFailures: [],
      flaky: capped,
    }),
  );
  expect(markdown).toContain("### TestPulse run #12: Running");
  expect(markdown).not.toContain("Duration");
  expect(markdown).toContain(
    "- [&lt;img src=x onerror=alert\\(1\\)&gt; \\[link\\]\\(https://evil\\.example\\) \\| \\*bold\\* next](",
  );
  expect(markdown).toContain(" in a/b\\_c\\.spec\\.ts");
  expect(markdown).not.toContain("<img");
  expect(markdown).not.toContain("Quarantined failures (");
  expect(markdown).toContain(`#### Flaky tests (first ${RUN_SUMMARY_LIST_LIMIT})`);
  expect(renderJobSummary(summary({ durationMs: 400 }))).toContain("Duration: under 1s");
  expect(renderJobSummary(summary({ durationMs: 42_000 }))).toContain("Duration: 42s");
});

it("[SC-GH-001] warns once and leaves the job summary alone when the summary request fails", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      Response.json({ success: false, error: { code: "INTERNAL", message: "boom" } }, { status: 500 }),
    ),
  );
  const session = new ReporterSession(config, playwrightRun({}, {}, null, 0, "1.63.0"));
  const { dir, path } = await tempFile();
  try {
    await expect(writeJobSummary(path, () => session.summary(runId))).resolves.toBeUndefined();
    await expect(readFile(path, "utf8")).rejects.toThrow();
    expect(warn.mock.calls).toEqual([["[TestPulse] Could not write the GitHub job summary."]]);
  } finally {
    await session.finish("passed");
    await rm(dir, { recursive: true, force: true });
  }
});

it("[SC-GH-001] writes the job summary only on GitHub Actions when it is turned on", () => {
  const github = { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: "/tmp/summary.md" };
  expect(jobSummaryPath({ github: { jobSummary: true } }, github)).toBe("/tmp/summary.md");
  expect(jobSummaryPath({}, { ...github, TESTPULSE_GITHUB_SUMMARY: "1" })).toBe("/tmp/summary.md");
  expect(jobSummaryPath({}, github)).toBeUndefined();
  expect(
    jobSummaryPath({ github: { jobSummary: false } }, { ...github, TESTPULSE_GITHUB_SUMMARY: "1" }),
  ).toBeUndefined();
  expect(jobSummaryPath({ github: { jobSummary: true } }, { ...github, GITHUB_ACTIONS: "false" })).toBeUndefined();
  expect(
    jobSummaryPath({ github: { jobSummary: true } }, { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: " " }),
  ).toBeUndefined();
});

it("[SC-QUA-013] lists new failures before failures of quarantined tests", () => {
  const markdown = renderJobSummary(summary());
  const newAt = markdown.indexOf("#### New failures (1)");
  const knownAt = markdown.indexOf("#### Quarantined failures (1)");
  expect(newAt).toBeGreaterThan(-1);
  expect(knownAt).toBeGreaterThan(newAt);
});
