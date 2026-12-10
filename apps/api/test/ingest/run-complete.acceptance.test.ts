import { truncateAll, useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { generateApiKeySecret } from "../../src/modules/api-keys/api-keys.service";
import type { QueueClient } from "../../src/queues/registry";
import type { RealtimePublisher } from "../../src/realtime/publisher";

const database = useTestDatabase();
const enqueue = vi.fn<QueueClient["enqueue"]>(async (_name, _data, opts) => opts?.jobId ?? "job");
const emit = vi.fn<RealtimePublisher["emit"]>();
const observedStatuses: string[] = [];
const startedAt = "2026-12-05T07:00:00Z";
const finishedAt = "2026-12-05T07:00:03Z";
let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({
    env: loadApiEnv({ NODE_ENV: "test" }),
    db: database.db,
    logger: false,
    queueClient: { enqueue, queue: vi.fn<QueueClient["queue"]>(), close: vi.fn<QueueClient["close"]>() },
    realtimePublisher: { emit },
    ingestClock: () => new Date(finishedAt),
  });
});

beforeEach(async () => {
  await truncateAll(database.db);
  enqueue.mockClear();
  emit.mockReset();
  observedStatuses.length = 0;
  emit.mockImplementation(async (event) => {
    if (event.type === "run:completed") {
      const run = await database.db.testRun.findUniqueOrThrow({ where: { id: event.payload.runId } });
      observedStatuses.push(run.status);
    }
    return { ...event, eventId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", version: 1 };
  });
});

afterAll(async () => {
  await app.close();
});

async function tenant(orgId?: string) {
  if (!orgId)
    orgId = (await database.db.organization.create({ data: { slug: crypto.randomUUID(), name: "Test org" } })).id;
  const project = await database.db.project.create({ data: { orgId, slug: crypto.randomUUID(), name: "Web" } });
  const user = await database.db.user.create({ data: { name: "Owner", email: `${project.id}@example.test` } });
  const { plaintextKey, ...hashed } = generateApiKeySecret();
  await database.db.apiKey.create({
    data: { ...hashed, orgId, projectId: project.id, createdById: user.id, name: "CI" },
  });
  return { authorization: `Bearer ${plaintextKey}`, orgId, projectId: project.id };
}

async function start(authorization: string, shardTotal = 1) {
  const externalRunId = crypto.randomUUID();
  const startBody = {
    externalRunId,
    branch: "main",
    commitSha: "abcdef0",
    ciProvider: "github",
    shardTotal,
    runner: { name: "playwright" },
    reporterVersion: "1.0.0",
    startedAt,
  };
  const first = await app.inject({
    method: "POST",
    url: "/api/v1/ingest/runs",
    headers: { authorization },
    payload: { ...startBody, shardIndex: 1 },
  });
  expect(first.statusCode).toBe(201);
  if (shardTotal === 2) {
    const second = await app.inject({
      method: "POST",
      url: "/api/v1/ingest/runs",
      headers: { authorization },
      payload: { ...startBody, shardIndex: 2 },
    });
    expect(second.statusCode).toBe(200);
  }
  return first.json<{ data: { runId: string } }>().data.runId;
}

function complete(authorization: string, runId: string, shardIndex: number, outcome = "passed", finish = finishedAt) {
  return app.inject({
    method: "POST",
    url: `/api/v1/ingest/runs/${runId}/complete`,
    headers: { authorization },
    payload: { shardIndex, outcome, finishedAt: finish },
  });
}

function results(authorization: string, runId: string, status: string) {
  return app.inject({
    method: "POST",
    url: `/api/v1/ingest/runs/${runId}/results`,
    headers: { authorization },
    payload: {
      batchId: crypto.randomUUID(),
      shardIndex: 1,
      results: [{ filePath: "tests/web.spec.ts", titlePath: ["renders"], status, retryCount: 0, durationMs: 12 }],
    },
  });
}

it("[SC-ING-007] [SC-ING-008] waits for every shard, preserves the first receipt, and publishes committed failure once", async () => {
  const { authorization, orgId, projectId } = await tenant();
  const runId = await start(authorization, 2);
  const first = await complete(authorization, runId, 1);
  expect(first.statusCode).toBe(200);
  expect(first.json<unknown>()).toMatchObject({ data: { runStatus: "RUNNING", shardsCompleted: 1, shardTotal: 2 } });
  expect((await results(authorization, runId, "failed")).statusCode).toBe(200);
  expect(enqueue).not.toHaveBeenCalled();

  const last = await complete(authorization, runId, 2, "passed", "2026-12-05T07:00:02Z");
  expect(last.statusCode).toBe(200);
  expect(last.json<unknown>()).toMatchObject({ data: { runStatus: "FAILED", shardsCompleted: 2, shardTotal: 2 } });
  expect((await complete(authorization, runId, 1, "interrupted")).json<unknown>()).toEqual(first.json<unknown>());
  expect((await complete(authorization, runId, 2)).json<unknown>()).toEqual(last.json<unknown>());
  expect((await results(authorization, runId, "passed")).statusCode).toBe(409);
  expect(observedStatuses).toEqual(["FAILED"]);
  expect(emit.mock.calls.filter(([event]) => event.type === "run:completed").map(([event]) => event)).toMatchObject([
    { orgId, projectId, payload: { runId, status: "FAILED", counters: { failed: 1 }, durationMs: 3000 } },
  ]);
  expect(enqueue.mock.calls.map(([name]) => name).sort()).toEqual(["flaky-analysis", "run.failed"]);
  for (const [, data] of enqueue.mock.calls) expect(data).toMatchObject({ orgId, projectId, runId });
});

it("[SC-ING-007] finalizes once under concurrent completion and gives interruption precedence", async () => {
  const { authorization } = await tenant();
  const runId = await start(authorization, 2);
  expect((await results(authorization, runId, "failed")).statusCode).toBe(200);
  const responses = await Promise.all([
    complete(authorization, runId, 1, "interrupted"),
    complete(authorization, runId, 2),
  ]);
  expect(responses.map(({ statusCode }) => statusCode)).toEqual([200, 200]);
  expect(responses.map((response) => response.json<{ data: { runStatus: string } }>().data.runStatus).sort()).toEqual([
    "CANCELLED",
    "RUNNING",
  ]);
  expect(observedStatuses).toEqual(["CANCELLED"]);
  expect(enqueue.mock.calls.map(([name]) => name)).toEqual(["flaky-analysis"]);
});

it("[SC-ING-007] emits recovery after a failed run when the next run reports only flaky tests", async () => {
  const { authorization } = await tenant();
  const failed = await start(authorization);
  expect((await results(authorization, failed, "failed")).statusCode).toBe(200);
  expect((await complete(authorization, failed, 1)).statusCode).toBe(200);
  enqueue.mockClear();
  const recovered = await start(authorization);
  expect((await results(authorization, recovered, "flaky")).statusCode).toBe(200);
  const response = await complete(authorization, recovered, 1);
  expect(response.statusCode).toBe(200);
  expect(response.json<unknown>()).toMatchObject({ data: { runStatus: "PASSED" } });
  expect(enqueue.mock.calls.map(([name]) => name).sort()).toEqual(["flaky-analysis", "run.recovered"]);
});

it("[SC-KEY-006] rejects foreign, invalid, and out-of-range completions without modifying the run", async () => {
  const owner = await tenant();
  const sibling = await tenant(owner.orgId);
  const foreign = await tenant();
  const runId = await start(owner.authorization);
  for (const authorization of [sibling.authorization, foreign.authorization]) {
    expect((await complete(authorization, runId, 1)).statusCode).toBe(404);
  }
  expect((await complete(owner.authorization, crypto.randomUUID(), 1)).statusCode).toBe(404);
  expect((await complete("Bearer invalid", runId, 1)).statusCode).toBe(401);
  expect((await complete(owner.authorization, runId, 2)).statusCode).toBe(400);
  expect((await complete(owner.authorization, runId, 1, "other")).statusCode).toBe(400);
  expect(await database.db.testRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
    status: "RUNNING",
    shardsCompleted: 0,
  });
  expect(enqueue).not.toHaveBeenCalled();
});

it("[SC-ING-008] serializes run finalization with a concurrent result batch", async () => {
  const { authorization } = await tenant();
  const runId = await start(authorization);
  const [reported, finished] = await Promise.all([
    results(authorization, runId, "failed"),
    complete(authorization, runId, 1),
  ]);
  expect(finished.statusCode).toBe(200);
  expect([200, 409]).toContain(reported.statusCode);
  const state =
    reported.statusCode === 200 ? { status: "FAILED", failedCount: 1 } : { status: "PASSED", failedCount: 0 };
  expect(await database.db.testRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject(state);
  expect(observedStatuses).toEqual([state.status]);
});

it("[SC-FLK-013] marks only fully completed eligible runs for durable scoring", async () => {
  const { authorization } = await tenant();
  const runId = await start(authorization, 2);
  const pending = async (id: string) =>
    (await database.db.testRun.findUniqueOrThrow({ where: { id } })).flakyAnalysisPending;
  expect((await complete(authorization, runId, 1)).statusCode).toBe(200);
  expect(await pending(runId)).toBe(false);
  expect((await complete(authorization, runId, 2)).statusCode).toBe(200);
  expect(await pending(runId)).toBe(true);
  const cancelled = await start(authorization);
  expect((await complete(authorization, cancelled, 1, "interrupted")).statusCode).toBe(200);
  expect(await pending(cancelled)).toBe(false);
});
