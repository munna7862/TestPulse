import { randomUUID } from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { generateApiKeySecret } from "../../src/modules/api-keys/api-keys.service";

// FR-ING-09 (master plan §10): 10,000 results sent as 10 batches of 1,000 are stored in under 5 seconds.
const database = useTestDatabase();
const BATCHES = 10;
const BATCH_SIZE = 1000;
const BUDGET_MS = 5000;
let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({
    env: loadApiEnv({ NODE_ENV: "test" }),
    db: database.db,
    logger: false,
    realtimePublisher: { emit: async (event) => ({ ...event, eventId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", version: 1 }) },
  });
});

afterAll(async () => {
  await app.close();
});

function batch(index: number) {
  return Array.from({ length: BATCH_SIZE }, (_, i) => {
    const n = index * BATCH_SIZE + i;
    return {
      filePath: `tests/area-${n % 50}.spec.ts`,
      titlePath: [`Area ${n % 50}`, `case ${n}`],
      runnerProject: "chromium",
      status: n % 97 === 0 ? "failed" : "passed",
      retryCount: 0,
      durationMs: 20 + (n % 300),
      ...(n % 97 === 0 ? { errorMessage: `expected 200, got 500 (case ${n})` } : {}),
    };
  });
}

it(
  "[SC-PERF-001] stores 10,000 results sent as 10 batches of 1,000 in under 5 seconds",
  { timeout: 60_000 },
  async () => {
    const { db } = database;
    const org = await db.organization.create({ data: { name: "Throughput", slug: "throughput" } });
    const user = await db.user.create({ data: { name: "Owner", email: "throughput@example.test" } });
    const project = await db.project.create({ data: { orgId: org.id, name: "Big suite", slug: "big-suite" } });
    const { plaintextKey, ...hashed } = generateApiKeySecret();
    await db.apiKey.create({
      data: { ...hashed, orgId: org.id, projectId: project.id, createdById: user.id, name: "CI" },
    });
    const authorization = `Bearer ${plaintextKey}`;
    const started = await app.inject({
      method: "POST",
      url: "/api/v1/ingest/runs",
      headers: { authorization },
      payload: {
        externalRunId: "github:perf:1",
        branch: "main",
        commitSha: "abcdef0",
        ciProvider: "github",
        shardIndex: 1,
        shardTotal: 1,
        runner: { name: "playwright" },
        reporterVersion: "1.0.0",
        startedAt: "2026-12-27T00:00:00Z",
      },
    });
    expect([200, 201]).toContain(started.statusCode);
    const { runId } = started.json<{ data: { runId: string } }>().data;
    const payloads = Array.from({ length: BATCHES }, (_, index) => ({
      batchId: randomUUID(),
      shardIndex: 1,
      results: batch(index),
    }));

    const begin = performance.now();
    for (const payload of payloads) {
      const response = await app.inject({
        method: "POST",
        url: `/api/v1/ingest/runs/${runId}/results`,
        headers: { authorization },
        payload,
      });
      expect(response.statusCode).toBe(200);
    }
    const elapsedMs = performance.now() - begin;

    expect(await db.testResult.count({ where: { projectId: project.id, runId } })).toBe(BATCHES * BATCH_SIZE);
    console.info(`[SC-PERF-001] ${BATCHES * BATCH_SIZE} results stored in ${Math.round(elapsedMs)} ms`);
    expect(elapsedMs).toBeLessThan(BUDGET_MS);
  },
);
