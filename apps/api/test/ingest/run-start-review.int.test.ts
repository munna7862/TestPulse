import { gzipSync } from "node:zlib";
import { truncateAll, useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { generateApiKeySecret } from "../../src/modules/api-keys/api-keys.service";
import type { RealtimePublisher } from "../../src/realtime/publisher";

const database = useTestDatabase();
const emit = vi.fn<RealtimePublisher["emit"]>(async (event) => ({
  ...event,
  eventId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
  version: 1,
}));
let app: FastifyInstance;
let afterKeyLookup: (() => Promise<void>) | undefined;

const body = {
  externalRunId: "legacy-run",
  branch: "main",
  commitSha: "abc1234",
  ciProvider: "github",
  shardIndex: 1,
  shardTotal: 1,
  expectedTestCount: 7,
  runner: { name: "playwright" },
  reporterVersion: "1.0.0",
  startedAt: "2026-11-29T05:30:00Z",
};

beforeAll(async () => {
  app = await buildApp({
    env: loadApiEnv({ NODE_ENV: "test" }),
    db: database.db,
    logger: false,
    realtimePublisher: { emit },
    rateLimitStore: {
      async hit(key: string) {
        if (key.startsWith("ingest:project:")) await afterKeyLookup?.();
        return { count: 1, resetMs: 1_000 };
      },
    },
  });
});

beforeEach(async () => {
  afterKeyLookup = undefined;
  emit.mockClear();
  await truncateAll(database.db);
});

afterAll(async () => {
  await app.close();
});

async function seedProject() {
  const org = await database.db.organization.create({ data: { name: "Org", slug: "org" } });
  const user = await database.db.user.create({ data: { name: "Owner", email: "owner@example.test" } });
  const project = await database.db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } });
  const { plaintextKey, ...hashed } = generateApiKeySecret();
  const key = await database.db.apiKey.create({
    data: { ...hashed, orgId: org.id, projectId: project.id, createdById: user.id, name: "CI" },
  });
  return { key, project, authorization: `Bearer ${plaintextKey}` };
}

it("[SC-ING-021] replaces a legacy aggregate when the same shard first sends its estimate", async () => {
  const { project, authorization } = await seedProject();
  const startedAt = new Date(body.startedAt);
  const legacy = await database.db.testRun.create({
    data: {
      projectId: project.id,
      runNumber: 1,
      externalRunId: body.externalRunId,
      branch: body.branch,
      commitSha: body.commitSha,
      ciProvider: body.ciProvider,
      runner: body.runner.name,
      reporterVersion: body.reporterVersion,
      shardTotal: 1,
      expectedTestCount: 7,
      startedAt,
      lastActivityAt: startedAt,
    },
  });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/ingest/runs",
    headers: { authorization },
    payload: body,
  });
  expect(response.statusCode).toBe(200);
  expect(await database.db.testRun.findUniqueOrThrow({ where: { id: legacy.id } })).toMatchObject({
    expectedTestCount: 7,
  });
});

it("[SC-ING-020] rejects corrupt or invalid gzip and enforces the decoded body limit", async () => {
  const { authorization } = await seedProject();
  const request = (payload: Buffer, bearer = authorization) =>
    app.inject({
      method: "POST",
      url: "/api/v1/ingest/runs",
      headers: { authorization: bearer, "content-type": "application/json", "content-encoding": "gzip" },
      payload,
    });

  const corrupt = await request(Buffer.from("invalid gzip"));
  expect(corrupt.statusCode).toBe(400);
  expect(corrupt.json<unknown>()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
  const invalid = await request(gzipSync(JSON.stringify({ ...body, shardIndex: 2 })));
  expect(invalid.statusCode).toBe(400);
  expect(invalid.json<unknown>()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
  const tooLarge = await request(gzipSync(JSON.stringify({ ...body, branch: "x".repeat(1_048_576) })));
  expect(tooLarge.statusCode).toBe(413);
  expect(tooLarge.json<unknown>()).toMatchObject({ error: { code: "PAYLOAD_TOO_LARGE" } });
  const unauthenticated = await request(Buffer.from("invalid gzip"), "Bearer invalid");
  expect(unauthenticated.statusCode).toBe(401);
  expect(await database.db.testRun.count()).toBe(0);
});

it("[SC-KEY-006] refuses a key revoked between bearer lookup and the run transaction", async () => {
  const { key, authorization } = await seedProject();
  let entered = false;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  afterKeyLookup = async () => {
    entered = true;
    await gate;
  };

  const pending = app.inject({ method: "POST", url: "/api/v1/ingest/runs", headers: { authorization }, payload: body });
  try {
    await expect.poll(() => entered).toBe(true);
    await database.db.apiKey.update({ where: { id: key.id }, data: { revokedAt: new Date() } });
  } finally {
    release();
  }
  const response = await pending;
  expect(response.statusCode).toBe(401);
  expect(response.json<unknown>()).toMatchObject({ error: { code: "INVALID_API_KEY" } });
  expect(await database.db.testRun.count()).toBe(0);
});

it("[SC-ING-003] [SC-ING-011] preserves both shards' results and deduplicates a shared case before any retry", async () => {
  const { authorization } = await seedProject();
  const headers = { authorization };
  const start = await app.inject({
    method: "POST",
    url: "/api/v1/ingest/runs",
    headers,
    payload: { ...body, shardTotal: 2 },
  });
  expect(start.statusCode).toBe(201);
  const { runId } = start.json<{ data: { runId: string } }>().data;

  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let arrived = 0;
  afterKeyLookup = async () => {
    arrived += 1;
    await gate;
  };

  const pending = Promise.all(
    [1, 2].map((shardIndex) =>
      app.inject({
        method: "POST",
        url: `/api/v1/ingest/runs/${runId}/results`,
        headers,
        payload: {
          batchId: crypto.randomUUID(),
          shardIndex,
          results: [`shard ${shardIndex}`, "shared case"].map((title) => ({
            filePath: shardIndex === 1 ? "tests\\web.spec.ts" : "tests/web.spec.ts",
            titlePath: [title],
            status: "passed",
            retryCount: 0,
            durationMs: 1,
          })),
        },
      }),
    ),
  );
  try {
    await expect.poll(() => arrived).toBe(2);
  } finally {
    release();
  }
  const responses = await pending;
  expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
  expect(
    responses.map((response) => response.json<{ data: { counters: { total: number } } }>().data.counters.total).sort(),
  ).toEqual([2, 3]);
  expect(await database.db.testRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
    totalCount: 3,
    passedCount: 3,
  });
  const rows = await database.db.testResult.findMany({ where: { runId }, include: { testCase: true } });
  const stored = rows.map(({ shardIndex, status, testCase }) => ({ shardIndex, status, title: testCase.title }));
  expect(stored).toHaveLength(3);
  expect(stored).toContainEqual({ shardIndex: 1, status: "PASSED", title: "shard 1" });
  expect(stored).toContainEqual({ shardIndex: 2, status: "PASSED", title: "shard 2" });
  expect(stored.filter(({ title }) => title === "shared case")).toHaveLength(1);
});

it("[SC-ING-005] keeps the newer result when an earlier batch ID is retried", async () => {
  const { authorization } = await seedProject();
  const headers = { authorization };
  const start = await app.inject({ method: "POST", url: "/api/v1/ingest/runs", headers, payload: body });
  expect(start.statusCode).toBe(201);
  const { runId } = start.json<{ data: { runId: string } }>().data;
  const send = (payload: Record<string, unknown>) =>
    app.inject({ method: "POST", url: `/api/v1/ingest/runs/${runId}/results`, headers, payload });
  const result = {
    filePath: "tests/web.spec.ts",
    titlePath: ["renders"],
    status: "failed",
    retryCount: 0,
    durationMs: 1,
  };
  const earlier = { batchId: crypto.randomUUID(), shardIndex: 1, results: [result] };
  expect((await send(earlier)).statusCode).toBe(200);
  const later = await send({ ...earlier, batchId: crypto.randomUUID(), results: [{ ...result, status: "passed" }] });
  expect(later.statusCode).toBe(200);
  const persisted = await database.db.testRun.findUniqueOrThrow({ where: { id: runId } });
  expect(emit.mock.calls.map(([event]) => event.type)).toEqual(["run:started", "run:progress", "run:progress"]);

  const retry = await send(earlier);
  expect(retry.statusCode).toBe(200);
  expect(retry.json<unknown>()).toMatchObject({ data: { accepted: 1, counters: { total: 1, passed: 1, failed: 0 } } });
  expect(await database.db.testResult.findMany({ where: { runId } })).toMatchObject([{ status: "PASSED" }]);
  expect(await database.db.testRun.findUniqueOrThrow({ where: { id: runId } })).toEqual(persisted);
  expect(emit).toHaveBeenCalledTimes(3);
});
