import { gzipSync } from "node:zlib";
import { truncateAll, useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { generateApiKeySecret } from "../../src/modules/api-keys/api-keys.service";
import type { RealtimePublisher } from "../../src/realtime/publisher";

const database = useTestDatabase();
const emit = vi.fn<RealtimePublisher["emit"]>();
const committedCounts: number[] = [];
let app: FastifyInstance;

const startBody = {
  externalRunId: "github:145:1",
  branch: "main",
  commitSha: "abcdef0",
  ciProvider: "github",
  shardIndex: 1,
  shardTotal: 1,
  runner: { name: "playwright" },
  reporterVersion: "1.0.0",
  startedAt: "2026-11-29T08:00:00Z",
};
const result = {
  filePath: "tests/web.spec.ts",
  titlePath: ["Web", "renders"],
  runnerProject: "chromium",
  status: "passed",
  retryCount: 0,
  durationMs: 9,
};

beforeAll(async () => {
  app = await buildApp({
    env: loadApiEnv({ NODE_ENV: "test" }),
    db: database.db,
    logger: false,
    realtimePublisher: { emit },
  });
});

beforeEach(async () => {
  await truncateAll(database.db);
  committedCounts.length = 0;
  emit.mockReset();
  emit.mockImplementation(async (event) => {
    if (event.type === "run:progress") {
      committedCounts.push(
        await database.db.testResult.count({
          where: { projectId: event.projectId, runId: event.payload.runId },
        }),
      );
    }
    return { ...event, eventId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", version: 1 };
  });
});

afterAll(async () => {
  await app.close();
});

async function orgFixture() {
  const slug = crypto.randomUUID();
  const org = await database.db.organization.create({ data: { name: "Test org", slug } });
  const user = await database.db.user.create({ data: { name: "Owner", email: `${slug}@example.test` } });
  return { org, user };
}

async function projectKey(owner: Awaited<ReturnType<typeof orgFixture>>, slug: string) {
  const project = await database.db.project.create({ data: { orgId: owner.org.id, name: slug, slug } });
  const { plaintextKey, ...hashed } = generateApiKeySecret();
  await database.db.apiKey.create({
    data: { ...hashed, orgId: owner.org.id, projectId: project.id, createdById: owner.user.id, name: "CI" },
  });
  return { project, authorization: `Bearer ${plaintextKey}` };
}

async function startRun(authorization: string, patch: Record<string, unknown> = {}) {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/ingest/runs",
    headers: { authorization },
    payload: { ...startBody, ...patch },
  });
  expect([200, 201]).toContain(response.statusCode);
  return response.json<{ data: { runId: string } }>().data.runId;
}

function batch(results: unknown[], shardIndex = 1) {
  return { results, shardIndex, batchId: crypto.randomUUID() };
}

function send(authorization: string, runId: string, payload: Record<string, unknown>) {
  return app.inject({
    method: "POST",
    url: `/api/v1/ingest/runs/${runId}/results`,
    headers: { authorization },
    payload,
  });
}

it("[SC-ING-004] commits 1,000 results and then publishes the counters and lean changed rows", async () => {
  const owner = await orgFixture();
  const { project, authorization } = await projectKey(owner, "web");
  const runId = await startRun(authorization, { expectedTestCount: 1_000 });
  const results = Array.from({ length: 1_000 }, (_, index) => ({
    ...result,
    titlePath: ["Web", `test ${index}`],
    ...(index === 0 ? { status: "failed", errorMessage: "Private error", stackTrace: "Private trace" } : {}),
  }));
  const response = await send(authorization, runId, batch(results));
  expect(response.statusCode).toBe(200);
  const counters = { total: 1_000, passed: 999, failed: 1, skipped: 0, flaky: 0, quarantinedFailed: 0 };
  expect(response.json<unknown>()).toEqual({ success: true, data: { accepted: 1_000, counters } });
  expect(committedCounts).toEqual([1_000]);
  expect(await database.db.testRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
    totalCount: 1_000,
    failedCount: 1,
  });
  const events = emit.mock.calls.map(([event]) => event).filter((event) => event.type === "run:progress");
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    orgId: owner.org.id,
    projectId: project.id,
    payload: { runId, counters, expectedTestCount: 1_000 },
  });
  expect(events[0]?.payload.results).toHaveLength(1_000);
  expect(JSON.stringify(events[0])).not.toMatch(/stackTrace|errorMessage|Private/);
  expect(await database.db.testResult.findFirst({ where: { runId, status: "FAILED" } })).toMatchObject({
    errorMessage: "Private error",
    stackTrace: "Private trace",
  });
});

it("[SC-ING-003] [SC-ING-005] [SC-ING-011] joins concurrent shards and deduplicates a retried cross-platform result", async () => {
  const { authorization, project } = await projectKey(await orgFixture(), "web");
  const runId = await startRun(authorization, { shardTotal: 2 });
  expect(await startRun(authorization, { shardTotal: 2, shardIndex: 2 })).toBe(runId);
  const windows = { ...result, filePath: "tests\\web.spec.ts", status: "failed" };
  const posix = { ...result, filePath: "./tests/web.spec.ts", status: "flaky", durationMs: 20 };
  const firefox = { ...result, runnerProject: "firefox" };
  const responses = await Promise.all([
    send(authorization, runId, batch([windows])),
    send(authorization, runId, batch([posix, firefox], 2)),
  ]);
  expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
  const retry = batch([posix, firefox], 2);
  const first = await send(authorization, runId, retry);
  const second = await send(authorization, runId, retry);
  expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
  expect(second.json<unknown>()).toEqual(first.json<unknown>());
  expect(second.json<unknown>()).toMatchObject({
    data: { accepted: 2, counters: { total: 2, passed: 1, flaky: 1, failed: 0 } },
  });
  expect(await database.db.testSuite.count({ where: { projectId: project.id } })).toBe(1);
  expect(await database.db.testCase.count({ where: { projectId: project.id } })).toBe(2);
  expect(await database.db.testResult.count({ where: { runId } })).toBe(2);
  const chromium = await database.db.testResult.findFirst({
    where: { runId, testCase: { runnerProject: "chromium" } },
  });
  expect(chromium).toMatchObject({ status: "FLAKY", durationMs: 20 });
});

it("[SC-ING-006] returns indexed validation errors and rejects oversized compressed batches with no partial writes", async () => {
  const { authorization } = await projectKey(await orgFixture(), "web");
  const runId = await startRun(authorization);
  const invalid = await send(authorization, runId, batch([result, { ...result, durationMs: -1 }]));
  expect(invalid.statusCode).toBe(400);
  expect(invalid.json<unknown>()).toMatchObject({
    error: { code: "VALIDATION_ERROR", details: { items: [{ index: 1, path: "/results/1/durationMs" }] } },
  });
  const tooMany = await send(authorization, runId, batch(Array.from({ length: 1_001 }, () => result)));
  expect(tooMany.statusCode).toBe(400);
  const tooLarge = await app.inject({
    method: "POST",
    url: `/api/v1/ingest/runs/${runId}/results`,
    headers: { authorization, "content-type": "application/json", "content-encoding": "gzip" },
    payload: gzipSync(
      JSON.stringify(batch(Array.from({ length: 200 }, () => ({ ...result, stackTrace: "x".repeat(32_768) })))),
    ),
  });
  expect(tooLarge.statusCode).toBe(413);
  expect(tooLarge.json<unknown>()).toMatchObject({ error: { code: "PAYLOAD_TOO_LARGE" } });
  expect(await database.db.testCase.count()).toBe(0);
  expect(await database.db.testResult.count()).toBe(0);
  expect(committedCounts).toEqual([]);
});

it("[SC-KEY-006] [SC-ING-022] hides sibling and foreign runs and refuses writes after completion", async () => {
  const owner = await orgFixture();
  const first = await projectKey(owner, "web");
  const sibling = await projectKey(owner, "sibling");
  const foreign = await projectKey(await orgFixture(), "foreign");
  const runId = await startRun(first.authorization);
  for (const authorization of [sibling.authorization, foreign.authorization]) {
    const response = await send(authorization, runId, batch([result]));
    expect(response.statusCode).toBe(404);
    expect(response.json<unknown>()).toMatchObject({ error: { code: "RUN_NOT_FOUND" } });
  }
  const unknown = await send(first.authorization, crypto.randomUUID(), batch([result]));
  expect(unknown.statusCode).toBe(404);
  await database.db.testRun.update({ where: { id: runId }, data: { status: "PASSED" } });
  const finished = await send(first.authorization, runId, batch([result]));
  expect(finished.statusCode).toBe(409);
  expect(finished.json<unknown>()).toMatchObject({ error: { code: "RUN_COMPLETED" } });
  expect(await database.db.testResult.count()).toBe(0);
});

it("[SC-ING-013] accepts results for a running run after the organization exhausts its run quota", async () => {
  const owner = await orgFixture();
  const { authorization } = await projectKey(owner, "web");
  const runId = await startRun(authorization);
  await database.db.organization.update({ where: { id: owner.org.id }, data: { runQuotaCount: 500 } });
  const refused = await app.inject({
    method: "POST",
    url: "/api/v1/ingest/runs",
    headers: { authorization },
    payload: { ...startBody, externalRunId: "over-quota" },
  });
  expect(refused.statusCode).toBe(429);
  const accepted = await send(authorization, runId, batch([result]));
  expect(accepted.statusCode).toBe(200);
  expect(await database.db.testResult.count({ where: { runId } })).toBe(1);
});
