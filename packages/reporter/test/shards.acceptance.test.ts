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
const config = join(import.meta.dirname, "fixtures", "shards.config.ts");
const apiKey = "test-only-reporter-key";

interface StartBody {
  externalRunId: string;
  shardIndex: number;
  shardTotal: number;
}

/**
 * A loopback stand-in for the ingestion API that behaves like the real one for shards: a start
 * with a known external run ID joins that run instead of making a new one.
 */
function ingestionStub() {
  const runs = new Map<string, string>();
  const starts: StartBody[] = [];
  const results: Array<{ runId: string; shardIndex: number; titles: string[] }> = [];
  const completions: Array<{ runId: string; shardIndex: number; outcome: string }> = [];
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      const path = request.url ?? "";
      response.setHeader("content-type", "application/json");
      if (request.headers.authorization !== `Bearer ${apiKey}`) {
        response.writeHead(401).end("{}");
        return;
      }
      const parsed = JSON.parse(body) as Record<string, unknown>;
      const runPath = /^\/api\/v1\/ingest\/runs\/([^/]+)\/(results|complete)$/.exec(path);
      if (path === "/api/v1/ingest/runs") {
        const start = parsed as unknown as StartBody;
        starts.push(start);
        const created = !runs.has(start.externalRunId);
        if (created) runs.set(start.externalRunId, `01950000-0000-7000-8000-00000000004${runs.size}`);
        const runId = runs.get(start.externalRunId);
        response.end(
          JSON.stringify({
            success: true,
            data: { runId, runNumber: 1, created, dashboardUrl: "http://localhost/runs/1" },
          }),
        );
      } else if (runPath?.[2] === "results") {
        const batch = ResultsBatchBodySchema.parse(parsed);
        results.push({
          runId: runPath[1] ?? "",
          shardIndex: batch.shardIndex,
          titles: batch.results.map(({ titlePath }) => titlePath.join(" › ")),
        });
        response.end(JSON.stringify({ success: true, data: { accepted: batch.results.length, duplicate: false } }));
      } else if (runPath?.[2] === "complete") {
        completions.push({
          runId: runPath[1] ?? "",
          shardIndex: Number(parsed.shardIndex),
          outcome: String(parsed.outcome),
        });
        response.end(JSON.stringify({ success: true, data: { status: "completed" } }));
      } else {
        response.writeHead(404).end("{}");
      }
    });
  });
  return { server, starts, results, completions };
}

it("[SC-REP-004] reports two Playwright shards of one CI run into a single TestPulse run", async () => {
  const stub = ingestionStub();
  const outputDir = await mkdtemp(join(tmpdir(), "testpulse-shards-"));
  try {
    stub.server.listen(0, "127.0.0.1");
    await once(stub.server, "listening");
    const address = stub.server.address();
    if (!address || typeof address === "string") throw new Error("Fixture ingestion listener has no TCP port");
    const env = {
      ...process.env,
      TESTPULSE_API_KEY: apiKey,
      TESTPULSE_API_URL: `http://127.0.0.1:${address.port}`,
      TESTPULSE_DISABLED: "0",
      TESTPULSE_RUN_ID: "",
      GITHUB_ACTIONS: "true",
      GITHUB_RUN_ID: "4242",
      GITHUB_RUN_ATTEMPT: "1",
      GITHUB_SHA: "abcdef0",
      GITHUB_REF_NAME: "main",
      GITHUB_HEAD_REF: "",
    };
    // Both shards run at the same time, as two jobs of one CI matrix would.
    await Promise.all(
      [1, 2].map((shard) =>
        runProcess(process.execPath, [cli, "test", "--config", config, `--shard=${shard}/2`], {
          env: { ...env, REPORTER_FIXTURE_OUTPUT: join(outputDir, `shard-${shard}`) },
          timeout: 30_000,
        }),
      ),
    );

    expect(stub.starts).toHaveLength(2);
    expect(new Set(stub.starts.map(({ externalRunId }) => externalRunId))).toEqual(new Set(["github:4242:1"]));
    expect(stub.starts.map(({ shardIndex }) => shardIndex).sort()).toEqual([1, 2]);
    expect(stub.starts.every(({ shardTotal }) => shardTotal === 2)).toBe(true);

    const runIds = new Set([...stub.results, ...stub.completions].map(({ runId }) => runId));
    expect(runIds.size).toBe(1);

    const titles = stub.results.flatMap(({ titles }) => titles);
    expect(new Set(titles)).toEqual(
      new Set(["alpha", "bravo", "charlie", "delta"].map((name) => `shard case ${name}`)),
    );
    expect(titles).toHaveLength(4);
    expect(new Set(stub.results.map(({ shardIndex }) => shardIndex))).toEqual(new Set([1, 2]));

    expect(stub.completions.map(({ shardIndex }) => shardIndex).sort()).toEqual([1, 2]);
    expect(stub.completions.every(({ outcome }) => outcome === "passed")).toBe(true);
  } finally {
    stub.server.closeAllConnections();
    await new Promise<void>((resolve) => stub.server.close(() => resolve()));
    await rm(outputDir, { recursive: true, force: true });
  }
}, 40_000);
