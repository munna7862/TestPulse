import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { promisify } from "node:util";
import { ResultsBatchBodySchema, StartRunBodySchema } from "@testpulse/shared";
import { expect, it } from "vitest";

const runProcess = promisify(execFile);
const cli = join(createRequire(import.meta.url).resolve("vitest/package.json"), "..", "vitest.mjs");
const config = join(import.meta.dirname, "fixtures", "vitest", "vitest.config.ts");
const runId = "01950000-0000-7000-8000-000000000031";
const apiKey = "test-only-vitest-reporter-key";

async function exercise(mode: "stream" | "offline") {
  const calls: Array<{ path: string; authorization: string | undefined; body: unknown }> = [];
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      const path = request.url ?? "";
      calls.push({ path, authorization: request.headers.authorization, body: JSON.parse(body) as unknown });
      response.setHeader("content-type", "application/json");
      if (mode === "offline") {
        response.writeHead(503).end(JSON.stringify({ secret: apiKey }));
        return;
      }
      response.end(
        JSON.stringify({
          success: true,
          data: { runId, runNumber: 1, created: true, dashboardUrl: "http://localhost/runs/1" },
        }),
      );
    });
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Fixture ingestion listener has no TCP port");
    const execution = await runProcess(process.execPath, [cli, "run", "--config", config], {
      env: {
        ...process.env,
        TESTPULSE_API_KEY: apiKey,
        TESTPULSE_API_URL: `http://127.0.0.1:${address.port}`,
        TESTPULSE_DISABLED: "0",
        TESTPULSE_RUN_ID: "",
        GITHUB_ACTIONS: "true",
        GITHUB_RUN_ID: "790",
        GITHUB_RUN_ATTEMPT: "1",
        GITHUB_SHA: "abcdef1",
        GITHUB_REF_NAME: "main",
        GITHUB_HEAD_REF: "",
        GITHUB_STEP_SUMMARY: "",
        CI: "true",
      },
      timeout: 30_000,
    }).then(
      (done) => ({ code: 0, output: done.stdout + done.stderr }),
      (failed: { code?: number; stdout?: string; stderr?: string }) => ({
        code: failed.code ?? -1,
        output: (failed.stdout ?? "") + (failed.stderr ?? ""),
      }),
    );
    return { calls, ...execution };
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

it("[SC-REP-002] ingests every result of the example Vitest suite and completes the run", async () => {
  const { calls, code } = await exercise("stream");
  expect(code).toBe(1); // One test fails; the reporter never changes Vitest's exit status.
  expect(calls[0]).toMatchObject({ path: "/api/v1/ingest/runs", authorization: `Bearer ${apiKey}` });
  expect(StartRunBodySchema.parse(calls[0]?.body)).toMatchObject({
    externalRunId: "github:790:1",
    branch: "main",
    commitSha: "abcdef1",
    shardIndex: 1,
    shardTotal: 1,
    runner: { name: "vitest" },
  });
  const reported = calls
    .filter(({ path }) => path === `/api/v1/ingest/runs/${runId}/results`)
    .flatMap(({ body }) => ResultsBatchBodySchema.parse(body).results);
  const byTitle = new Map(reported.map((result) => [result.titlePath.join(" > "), result]));
  expect([...byTitle.keys()].sort()).toEqual([
    "checkout > fails",
    "checkout > is skipped",
    "checkout > passes",
    "checkout > passes on retry",
  ]);
  expect(byTitle.get("checkout > passes")).toMatchObject({
    filePath: "example.vitest.ts",
    runnerProject: "unit",
    status: "passed",
    retryCount: 0,
  });
  expect(byTitle.get("checkout > passes on retry")).toMatchObject({ status: "flaky", retryCount: 1 });
  expect(byTitle.get("checkout > is skipped")).toMatchObject({ status: "skipped" });
  const failed = byTitle.get("checkout > fails");
  expect(failed).toMatchObject({ status: "failed" });
  expect(failed?.errorMessage).toContain("expected 'Bearer abc' to be 'ok'");
  expect(calls.at(-1)).toMatchObject({ path: `/api/v1/ingest/runs/${runId}/complete`, body: { outcome: "failed" } });
}, 35_000);

it("[SC-REP-002] keeps Vitest's exit status and prints one credential-free warning when delivery fails", async () => {
  const { calls, code, output } = await exercise("offline");
  expect(code).toBe(1);
  expect(calls.length).toBeGreaterThan(0);
  expect(output.match(/\[TestPulse\] .*delivery.*failed/gi)).toHaveLength(1);
  expect(output).not.toContain(apiKey);
}, 35_000);
