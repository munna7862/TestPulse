import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { ResultsBatchBodySchema } from "@testpulse/shared";
import { expect, it } from "vitest";

const runProcess = promisify(execFile);
const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
const config = join(import.meta.dirname, "fixtures", "playwright.config.ts");
const runId = "01950000-0000-7000-8000-000000000030";
const apiKey = "test-only-reporter-key";

async function exercise(mode: "stream" | "offline" | "disabled") {
  const calls: Array<{ path: string; authorization: string | undefined; body: unknown }> = [];
  let storedBatch = false;
  let batchAttempts = 0;
  const server = createServer((request, response) => {
    if (request.url === "/probe") {
      response.writeHead(storedBatch ? 200 : 404).end();
      return;
    }
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      const path = request.url ?? "";
      const parsed: unknown = JSON.parse(body);
      calls.push({ path, authorization: request.headers.authorization, body: parsed });
      response.setHeader("content-type", "application/json");
      if (mode === "offline") {
        response.writeHead(503).end(JSON.stringify({ secret: apiKey }));
      } else if (path.endsWith("/results") && ++batchAttempts === 1) {
        response.writeHead(503).end("{}");
      } else {
        if (path.endsWith("/results")) storedBatch = true;
        response.end(
          JSON.stringify({
            success: true,
            data: { runId, runNumber: 1, created: true, dashboardUrl: "http://localhost/runs/1" },
          }),
        );
      }
    });
  });
  const outputDir = await mkdtemp(join(tmpdir(), "testpulse-reporter-"));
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
        TESTPULSE_DISABLED: mode === "disabled" ? "1" : "0",
        TESTPULSE_RUN_ID: "",
        GITHUB_ACTIONS: "true",
        GITHUB_RUN_ID: "789",
        GITHUB_RUN_ATTEMPT: "2",
        GITHUB_SHA: "abcdef0",
        GITHUB_REF_NAME: "main",
        REPORTER_FIXTURE_OUTPUT: outputDir,
        REPORTER_FIXTURE_WAIT_FOR_BATCH: mode === "stream" ? "1" : "0",
      },
      timeout: 30_000,
    });
    return { calls, output: execution.stdout + execution.stderr };
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(outputDir, { recursive: true, force: true });
  }
}

it("[SC-REP-001] [SC-REP-003] streams before the suite ends and sends a flaky retry and final completion", async () => {
  const { calls } = await exercise("stream");
  expect(calls[0]).toMatchObject({
    path: "/api/v1/ingest/runs",
    authorization: `Bearer ${apiKey}`,
    body: { externalRunId: "github:789:2", shardIndex: 1, shardTotal: 1, expectedTestCount: 3 },
  });
  const results = calls.filter(({ path }) => path.endsWith("/results"));
  expect(results.length).toBeGreaterThanOrEqual(2);
  expect(results[0]?.body).toEqual(results[1]?.body);
  const reported = results.slice(1).flatMap(({ body }) => ResultsBatchBodySchema.parse(body).results);
  expect(reported.find(({ titlePath }) => titlePath.at(-1) === "passes on retry")).toMatchObject({
    filePath: "example.spec.ts",
    titlePath: ["passes on retry"],
    runnerProject: "api-only",
    status: "flaky",
    retryCount: 1,
  });
  expect(calls.at(-1)).toMatchObject({ path: `/api/v1/ingest/runs/${runId}/complete`, body: { outcome: "passed" } });
}, 35_000);

it("[SC-REP-006] preserves the Playwright exit status and prints one credential-free warning when delivery fails", async () => {
  const { calls, output } = await exercise("offline");
  expect(calls.length).toBeGreaterThan(0);
  expect(output.match(/\[TestPulse\] .*delivery.*failed/gi)).toHaveLength(1);
  expect(output).not.toContain(apiKey);
}, 35_000);

it("[SC-REP-008] makes no ingestion requests when disabled", async () => {
  const { calls } = await exercise("disabled");
  expect(calls).toEqual([]);
}, 35_000);
