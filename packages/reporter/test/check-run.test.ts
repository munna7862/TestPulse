import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunSummary } from "@testpulse/shared";
import { afterEach, expect, it, vi } from "vitest";
import { checkRunTarget, FailureAnnotations, publishCheckRun } from "../src/github/check-run";

const app = "https://testpulse.example/o/acme/p/web";
const headSha = "b".repeat(40);
const target = {
  apiUrl: "https://api.github.example",
  repository: "acme/web",
  token: "test-token",
  headSha,
  name: "TestPulse",
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function summary(status: RunSummary["status"], failed: number): RunSummary {
  return {
    runId: "01950000-0000-7000-8000-000000000034",
    runNumber: 4,
    status,
    counters: { total: 130, passed: 130 - failed, failed, skipped: 0, flaky: 0, quarantinedFailed: 0 },
    newFailures: [],
    quarantinedFailures: [],
    flaky: [],
    dashboardUrl: `${app}/runs/4`,
  };
}

function fakeGitHub() {
  const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, options) => {
      if (typeof input !== "string") throw new Error("Expected a URL string");
      const body = typeof options?.body === "string" ? (JSON.parse(options.body) as Record<string, unknown>) : {};
      calls.push({ method: options?.method ?? "GET", path: new URL(input).pathname, body });
      return Response.json({ id: 77 }, { status: options?.method === "POST" ? 201 : 200 });
    }),
  );
  return calls;
}

function annotationsOf(body: Record<string, unknown>): unknown[] {
  const output = body.output as { annotations: unknown[] };
  return output.annotations;
}

it("[SC-GH-003] creates one completed check run and sends 120 failure annotations in batches of 50", async () => {
  const calls = fakeGitHub();
  const failures = new FailureAnnotations();
  for (let i = 0; i < 120; i += 1) {
    failures.add({ path: "tests/a.spec.ts", line: i + 1, title: `fails ${i}`, message: i === 0 ? "" : `boom ${i}` });
  }
  await publishCheckRun(target, async () => summary("FAILED", 120), failures.items, false);

  expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
    "POST /repos/acme/web/check-runs",
    "PATCH /repos/acme/web/check-runs/77",
    "PATCH /repos/acme/web/check-runs/77",
  ]);
  expect(calls[0]?.body).toMatchObject({
    name: "TestPulse",
    head_sha: headSha,
    status: "completed",
    conclusion: "failure",
    details_url: `${app}/runs/4`,
    output: { title: "120 failed of 130" },
  });
  expect(calls.map(({ body }) => annotationsOf(body).length)).toEqual([50, 50, 20]);
  expect(annotationsOf(calls[0]?.body ?? {})[0]).toEqual({
    path: "tests/a.spec.ts",
    start_line: 1,
    end_line: 1,
    annotation_level: "failure",
    title: "fails 0",
    message: "Test failed",
  });
});

it("[SC-GH-003] uses the local outcome while other shards still run and keeps at most 1,000 annotations", async () => {
  const calls = fakeGitHub();
  await publishCheckRun(target, async () => summary("RUNNING", 0), [], true);
  expect(calls[0]?.body).toMatchObject({
    conclusion: "success",
    output: { title: "130 tests passed", annotations: [] },
  });
  await publishCheckRun(target, async () => summary("RUNNING", 1), [], false);
  expect(calls[1]?.body).toMatchObject({ conclusion: "failure" });
  const failures = new FailureAnnotations();
  for (let i = 0; i < 1005; i += 1) failures.add({ path: "a.spec.ts", line: 1, title: "x", message: "y" });
  expect(failures.items).toHaveLength(1000);
});

it("[SC-GH-004] warns once and keeps going when the token cannot write checks", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => new Response(null, { status: 403 })),
  );
  await expect(publishCheckRun(target, async () => summary("PASSED", 0), [], true)).resolves.toBeUndefined();
  expect(warn.mock.calls).toEqual([["[TestPulse] Could not update the GitHub check run."]]);
});

it("[SC-GH-003] checks the pull request head commit, or the pushed commit on other runs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "testpulse-check-"));
  try {
    const event = join(dir, "event.json");
    await writeFile(event, JSON.stringify({ pull_request: { number: 3, head: { sha: headSha } } }));
    const env = {
      GITHUB_ACTIONS: "true",
      GITHUB_TOKEN: "test-token",
      GITHUB_REPOSITORY: "acme/web",
      GITHUB_API_URL: "https://api.github.example",
      GITHUB_SHA: "c".repeat(40),
    };
    expect(checkRunTarget({ ...env, GITHUB_EVENT_NAME: "pull_request", GITHUB_EVENT_PATH: event }, null)).toEqual(
      target,
    );
    expect(checkRunTarget({ ...env, GITHUB_EVENT_NAME: "push" }, { current: 2, total: 3 })).toMatchObject({
      headSha: "c".repeat(40),
      name: "TestPulse (shard 2/3)",
    });
    expect(checkRunTarget({ ...env, GITHUB_SHA: "abc" }, null)).toBeUndefined();
    expect(checkRunTarget({ ...env, GITHUB_TOKEN: "" }, null)).toBeUndefined();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
