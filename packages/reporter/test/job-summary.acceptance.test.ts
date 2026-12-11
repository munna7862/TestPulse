import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const runProcess = promisify(execFile);
const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
const config = join(import.meta.dirname, "fixtures", "playwright.config.ts");
const runId = "01950000-0000-7000-8000-000000000032";
const apiKey = "test-only-summary-key";
const app = "https://testpulse.example/o/acme/p/web";

async function exercise(summaryStatus: 200 | 500) {
  const paths: string[] = [];
  const server = createServer((request, response) => {
    paths.push(`${request.method ?? ""} ${request.url ?? ""}`);
    request.resume();
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      if (request.url?.endsWith("/summary")) {
        const data = {
          runId,
          runNumber: 3,
          status: "PASSED",
          counters: { total: 3, passed: 2, failed: 0, skipped: 0, flaky: 1, quarantinedFailed: 0 },
          durationMs: 4_000,
          newFailures: [],
          quarantinedFailures: [],
          flaky: [{ title: "passes on retry", filePath: "example.spec.ts", testCaseUrl: `${app}/tests/9` }],
          dashboardUrl: `${app}/runs/3`,
        };
        response.writeHead(summaryStatus).end(JSON.stringify(summaryStatus === 200 ? { success: true, data } : {}));
        return;
      }
      response.end(
        JSON.stringify({ success: true, data: { runId, runNumber: 3, created: true, dashboardUrl: `${app}/runs/3` } }),
      );
    });
  });
  const workDir = await mkdtemp(join(tmpdir(), "testpulse-job-summary-"));
  const summaryFile = join(workDir, "step-summary.md");
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Fixture ingestion listener has no TCP port");
    const execution = await runProcess(process.execPath, [cli, "test", "--config", config], {
      env: {
        ...process.env,
        TESTPULSE_API_KEY: apiKey,
        TESTPULSE_API_URL: `http://127.0.0.1:${address.port}`,
        TESTPULSE_DISABLED: "0",
        TESTPULSE_RUN_ID: "",
        TESTPULSE_GITHUB_SUMMARY: "1",
        GITHUB_ACTIONS: "true",
        GITHUB_STEP_SUMMARY: summaryFile,
        GITHUB_RUN_ID: "790",
        GITHUB_RUN_ATTEMPT: "1",
        GITHUB_SHA: "abcdef0",
        GITHUB_REF_NAME: "main",
        REPORTER_FIXTURE_OUTPUT: join(workDir, "output"),
        REPORTER_FIXTURE_WAIT_FOR_BATCH: "0",
      },
      timeout: 30_000,
    });
    const markdown = await readFile(summaryFile, "utf8").catch(() => undefined);
    return { paths, markdown, output: execution.stdout + execution.stderr };
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(workDir, { recursive: true, force: true });
  }
}

it("[SC-GH-001] writes the TestPulse results and dashboard link to the GitHub job summary after completion", async () => {
  const { paths, markdown } = await exercise(200);
  expect(paths.slice(-2)).toEqual([
    `POST /api/v1/ingest/runs/${runId}/complete`,
    `GET /api/v1/ingest/runs/${runId}/summary`,
  ]);
  expect(markdown).toContain("### TestPulse run #3: Passed");
  expect(markdown).toContain("| 3 | 2 | 0 | 0 | 1 | 0 |");
  expect(markdown).toContain(`- [passes on retry](${app}/tests/9) in example\\.spec\\.ts`);
  expect(markdown).toContain(`[Open the run in TestPulse](${app}/runs/3)`);
}, 35_000);

it("[SC-GH-001] keeps the Playwright exit status and prints one warning when the summary is unavailable", async () => {
  const { markdown, output } = await exercise(500);
  expect(markdown).toBeUndefined();
  expect(output.match(/\[TestPulse\] Could not write the GitHub job summary\./g)).toHaveLength(1);
  expect(output).not.toContain(apiKey);
}, 35_000);
