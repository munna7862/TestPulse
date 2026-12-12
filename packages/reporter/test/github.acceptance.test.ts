import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const runProcess = promisify(execFile);
const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
const config = join(import.meta.dirname, "fixtures", "playwright.config.ts");
const runId = "01950000-0000-7000-8000-000000000035";
const app = "https://testpulse.example/o/acme/p/web";
const headSha = "d".repeat(40);
const githubToken = "test-only-github-token";

it("[SC-GH-002] [SC-GH-003] posts one pull request comment across re-runs and a check run for the head commit", async () => {
  const comments: Array<{ id: number; body: string }> = [];
  const checkRuns: Array<Record<string, unknown>> = [];
  const github: string[] = [];
  const server = createServer((request, response) => {
    let raw = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      raw += chunk;
    });
    request.on("end", () => {
      const path = request.url ?? "";
      const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
      response.setHeader("content-type", "application/json");
      if (path.startsWith("/repos/")) {
        github.push(`${request.method ?? ""} ${path}`);
        if (request.headers.authorization !== `Bearer ${githubToken}`) {
          response.writeHead(401).end("{}");
        } else if (path.startsWith("/repos/acme/web/issues/7/comments?")) {
          response.end(JSON.stringify(comments));
        } else if (path === "/repos/acme/web/issues/7/comments") {
          comments.push({ id: 900 + comments.length, body: String(body.body) });
          response.writeHead(201).end("{}");
        } else if (path.startsWith("/repos/acme/web/issues/comments/")) {
          const comment = comments.find(({ id }) => path.endsWith(`/${id}`));
          if (comment) comment.body = String(body.body);
          response.writeHead(comment ? 200 : 404).end("{}");
        } else if (path === "/repos/acme/web/check-runs") {
          checkRuns.push(body);
          response.writeHead(201).end(JSON.stringify({ id: 55 }));
        } else {
          response.writeHead(404).end("{}");
        }
        return;
      }
      if (path.endsWith("/summary")) {
        const data = {
          runId,
          runNumber: 8,
          status: "PASSED",
          counters: { total: 3, passed: 2, failed: 0, skipped: 0, flaky: 1, quarantinedFailed: 0 },
          newFailures: [],
          quarantinedFailures: [],
          flaky: [{ title: "passes on retry", filePath: "example.spec.ts", testCaseUrl: `${app}/tests/1` }],
          dashboardUrl: `${app}/runs/8`,
        };
        response.end(JSON.stringify({ success: true, data }));
        return;
      }
      response.end(
        JSON.stringify({ success: true, data: { runId, runNumber: 8, created: true, dashboardUrl: `${app}/runs/8` } }),
      );
    });
  });
  const workDir = await mkdtemp(join(tmpdir(), "testpulse-github-"));
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Fixture listener has no TCP port");
    const origin = `http://127.0.0.1:${address.port}`;
    const eventPath = join(workDir, "event.json");
    await writeFile(eventPath, JSON.stringify({ pull_request: { number: 7, head: { sha: headSha } } }));
    const env = {
      ...process.env,
      TESTPULSE_API_KEY: "test-only-ingest-key",
      TESTPULSE_API_URL: origin,
      TESTPULSE_DISABLED: "0",
      TESTPULSE_RUN_ID: "",
      TESTPULSE_GITHUB_SUMMARY: "0",
      TESTPULSE_GITHUB_COMMENT: "1",
      TESTPULSE_GITHUB_CHECK_RUN: "1",
      GITHUB_ACTIONS: "true",
      GITHUB_API_URL: origin,
      GITHUB_TOKEN: githubToken,
      GITHUB_REPOSITORY: "acme/web",
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_RUN_ID: "791",
      GITHUB_RUN_ATTEMPT: "1",
      GITHUB_SHA: "e".repeat(40),
      GITHUB_REF_NAME: "7/merge",
      REPORTER_FIXTURE_OUTPUT: join(workDir, "output"),
      REPORTER_FIXTURE_WAIT_FOR_BATCH: "0",
    };
    const first = await runProcess(process.execPath, [cli, "test", "--config", config], { env, timeout: 30_000 });
    await runProcess(process.execPath, [cli, "test", "--config", config], { env, timeout: 30_000 });

    expect(comments).toHaveLength(1);
    expect(comments[0]?.body).toContain("<!-- testpulse:run-summary -->\n### TestPulse run #8: Passed");
    expect(github.filter((call) => call.startsWith("PATCH /repos/acme/web/issues/comments/900"))).toHaveLength(1);
    expect(checkRuns).toHaveLength(2);
    expect(checkRuns[0]).toMatchObject({
      name: "TestPulse",
      head_sha: headSha,
      conclusion: "success",
      output: { title: "3 tests passed" },
    });
    expect(first.stdout + first.stderr).not.toContain(githubToken);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(workDir, { recursive: true, force: true });
  }
}, 70_000);
