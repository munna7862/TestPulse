import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fingerprintTest, ResultsBatchBodySchema } from "@testpulse/shared";
import { expect, it } from "vitest";

const runProcess = promisify(execFile);
const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
const config = join(import.meta.dirname, "fixtures", "quarantine.config.ts");
const runId = "01950000-0000-7000-8000-000000000031";
const apiKey = "test-only-quarantine-key";

interface Scenario {
  mode?: "non-blocking";
  newFailure?: boolean;
  listUnavailable?: boolean;
}

async function exercise({ mode, newFailure = false, listUnavailable = false }: Scenario) {
  const known = await fingerprintTest({
    filePath: "quarantine.spec.ts",
    titlePath: ["known quarantined failure"],
    runnerProject: "api-only",
  });
  const calls: Array<{ method: string | undefined; path: string; body: unknown }> = [];
  const server = createServer((request, response) => {
    const path = request.url ?? "";
    response.setHeader("content-type", "application/json");
    if (request.method === "GET" && path === "/api/v1/ingest/quarantined-tests") {
      calls.push({ method: "GET", path, body: undefined });
      if (listUnavailable) response.writeHead(503).end("{}");
      else response.end(JSON.stringify({ identifiers: [known], generatedAt: new Date().toISOString() }));
      return;
    }
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      calls.push({ method: request.method, path, body: JSON.parse(body) as unknown });
      response.end(
        JSON.stringify({
          success: true,
          data: { runId, runNumber: 1, created: true, dashboardUrl: "http://localhost/runs/1" },
        }),
      );
    });
  });
  const outputDir = await mkdtemp(join(tmpdir(), "testpulse-quarantine-"));
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Fixture ingestion listener has no TCP port");
    const env = {
      ...process.env,
      TESTPULSE_API_KEY: apiKey,
      TESTPULSE_API_URL: `http://127.0.0.1:${address.port}`,
      TESTPULSE_DISABLED: "0",
      TESTPULSE_QUARANTINE_MODE: "",
      TESTPULSE_RUN_ID: "quarantine-fixture",
      REPORTER_FIXTURE_OUTPUT: outputDir,
      REPORTER_FIXTURE_QUARANTINE_MODE: mode ?? "",
      REPORTER_FIXTURE_NEW_FAILURE: newFailure ? "1" : "0",
    };
    let exitCode = 0;
    let output = "";
    try {
      const execution = await runProcess(process.execPath, [cli, "test", "--config", config], { env, timeout: 30_000 });
      output = execution.stdout + execution.stderr;
    } catch (error) {
      const failed = error as { code?: number; stdout?: string; stderr?: string };
      exitCode = failed.code ?? -1;
      output = `${failed.stdout ?? ""}${failed.stderr ?? ""}`;
    }
    const results = calls
      .filter(({ path }) => path.endsWith("/results"))
      .flatMap(({ body }) => ResultsBatchBodySchema.parse(body).results);
    return { exitCode, output, calls, results };
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(outputDir, { recursive: true, force: true });
  }
}

it("[SC-REP-010] non-blocking mode passes the runner when every failure is quarantined, and still stores the failure", async () => {
  const { exitCode, output, calls, results } = await exercise({ mode: "non-blocking" });
  expect(exitCode).toBe(0);
  expect(output).toContain("Every failure in this run is quarantined");
  expect(calls.filter(({ method }) => method === "GET")).toHaveLength(1);
  expect(results.find(({ titlePath }) => titlePath.at(-1) === "known quarantined failure")?.status).toBe("failed");
  expect(calls.at(-1)).toMatchObject({ path: `/api/v1/ingest/runs/${runId}/complete`, body: { outcome: "failed" } });
}, 35_000);

it("[SC-REP-010] non-blocking mode still fails the runner when a failure is not quarantined", async () => {
  const { exitCode, output } = await exercise({ mode: "non-blocking", newFailure: true });
  expect(exitCode).toBe(1);
  expect(output).not.toContain("Every failure in this run is quarantined");
}, 35_000);

it("[SC-REP-010] non-blocking mode fails open to advisory when the quarantine list is unavailable", async () => {
  const { exitCode, output } = await exercise({ mode: "non-blocking", listUnavailable: true });
  expect(exitCode).toBe(1);
  expect(output).not.toContain(apiKey);
}, 35_000);

it("[SC-REP-012] advisory mode leaves the exit code failed and never reads the quarantine list", async () => {
  const { exitCode, calls } = await exercise({});
  expect(exitCode).toBe(1);
  expect(calls.filter(({ method }) => method === "GET")).toEqual([]);
}, 35_000);
