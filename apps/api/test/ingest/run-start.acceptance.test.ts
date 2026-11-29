import { Writable } from "node:stream";
import { gzipSync } from "node:zlib";
import { truncateAll, useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { generateApiKeySecret } from "../../src/modules/api-keys/api-keys.service";
import { MemoryRateLimitStore } from "../../src/modules/auth/rate-limiter";
import type { RealtimePublisher } from "../../src/realtime/publisher";

const database = useTestDatabase();
const emit = vi.fn<RealtimePublisher["emit"]>();
const rateLimit = new MemoryRateLimitStore();
const logs: string[] = [];
let barrier: { arrivals: number; gate: Promise<void> } | undefined;
let app: FastifyInstance;
let now = new Date("2027-01-12T12:00:00Z");

const startBody = {
  externalRunId: "github:123:1",
  branch: "main",
  commitSha: "abcdeff",
  ciProvider: "github",
  shardIndex: 1,
  shardTotal: 1,
  runner: { name: "playwright" },
  reporterVersion: "1.0.0",
  startedAt: "2027-01-12T11:59:30Z",
};

interface StartData {
  runId: string;
  runNumber: number;
  created: boolean;
  dashboardUrl: string;
}

function start(key?: string, payload: Record<string, unknown> = startBody) {
  return app.inject({
    method: "POST",
    url: "/api/v1/ingest/runs",
    headers: key ? { authorization: `Bearer ${key}` } : {},
    payload,
  });
}

async function workspace() {
  const slug = crypto.randomUUID();
  const org = await database.db.organization.create({ data: { name: "Test org", slug } });
  const user = await database.db.user.create({ data: { name: "Owner", email: `${slug}@example.com` } });
  return { org, user };
}

async function projectWithKey(owner: Awaited<ReturnType<typeof workspace>>, slug = "web") {
  const project = await database.db.project.create({ data: { orgId: owner.org.id, name: slug, slug } });
  const { plaintextKey, ...hashed } = generateApiKeySecret();
  const key = await database.db.apiKey.create({
    data: { ...hashed, orgId: owner.org.id, projectId: project.id, createdById: owner.user.id, name: "CI" },
  });
  return { project, key, plaintextKey };
}

async function overlap<T>(requests: [() => PromiseLike<T>, () => PromiseLike<T>]): Promise<T[]> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const current = { arrivals: 0, gate };
  barrier = current;
  const responses = Promise.all(requests.map(async (request) => await request()));
  try {
    await expect.poll(() => current.arrivals).toBe(2);
  } finally {
    release();
    barrier = undefined;
  }
  return await responses;
}

beforeAll(async () => {
  const options = {
    env: loadApiEnv({ NODE_ENV: "test", APP_URL: "https://testpulse.example" }),
    db: database.db,
    loggerStream: new Writable({
      write(chunk: Buffer, _encoding, callback) {
        logs.push(chunk.toString());
        callback();
      },
    }),
    rateLimitStore: {
      async hit(key: string, windowMs: number) {
        if (barrier && key.startsWith("ingest:project:")) {
          const current = barrier;
          current.arrivals += 1;
          await current.gate;
        }
        return await rateLimit.hit(key, windowMs);
      },
    },
    realtimePublisher: { emit },
    ingestClock: () => now,
  };
  app = await buildApp(options);
  await app.ready();
});

beforeEach(async () => {
  await truncateAll(database.db);
  now = new Date("2027-01-12T12:00:00Z");
  logs.length = 0;
  emit.mockReset();
  emit.mockImplementation(async (event) => {
    const run = await database.db.testRun.findFirstOrThrow({
      where: { id: event.payload.runId, projectId: event.projectId },
    });
    expect(run.status).toBe("RUNNING");
    return { ...event, eventId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", version: 1 };
  });
});

afterAll(async () => {
  await app.close();
});

describe("start a run", () => {
  it("[SC-ING-001] allocates the next run number and publishes after commit", async () => {
    const owner = await workspace();
    const { project, plaintextKey } = await projectWithKey(owner);
    const first = await start(plaintextKey);
    const second = await start(plaintextKey, { ...startBody, externalRunId: "github:124:1" });
    expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
    const { data } = first.json<{ data: StartData }>();
    expect(data).toMatchObject({
      runNumber: 1,
      created: true,
      dashboardUrl: `https://testpulse.example/o/${owner.org.slug}/p/${project.slug}/runs/1`,
    });
    expect(second.json<{ data: StartData }>().data.runNumber).toBe(2);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit.mock.calls[0]?.[0]).toMatchObject({
      type: "run:started",
      orgId: owner.org.id,
      projectId: project.id,
      payload: { runId: data.runId, runNumber: 1 },
    });
    expect(logs.join("")).not.toContain("failed to publish");
  });

  it("[SC-ING-002] concurrent distinct shards share one run and a retry preserves the first estimate", async () => {
    const { project, plaintextKey } = await projectWithKey(await workspace());
    const shard1 = { ...startBody, shardTotal: 2, expectedTestCount: 7 };
    const shard2 = { ...shard1, shardIndex: 2, expectedTestCount: 3 };
    const results = await overlap([() => start(plaintextKey, shard1), () => start(plaintextKey, shard2)]);
    expect(results.map((response) => response.statusCode).sort()).toEqual([200, 201]);
    const runs = results.map((response) => response.json<{ data: StartData }>().data);
    expect(runs[0]?.runId).toBe(runs[1]?.runId);
    expect(runs.map((run) => run.runNumber)).toEqual([1, 1]);
    const retry = await start(plaintextKey, { ...shard1, expectedTestCount: 100 });
    expect(retry.statusCode).toBe(200);
    const stored = await database.db.testRun.findMany({ where: { projectId: project.id } });
    expect(stored).toHaveLength(1);
    expect(stored[0]?.expectedTestCount).toBe(10);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("[SC-ING-015] refuses a mismatch and a previously finalized run", async () => {
    const { plaintextKey } = await projectWithKey(await workspace());
    const started = await start(plaintextKey);
    expect(started.statusCode).toBe(201);
    const mismatch = await start(plaintextKey, { ...startBody, shardTotal: 2 });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json<unknown>()).toMatchObject({ error: { code: "SHARD_MISMATCH" } });
    const { runId } = started.json<{ data: StartData }>().data;
    await database.db.testRun.update({ where: { id: runId }, data: { status: "PASSED" } });
    const late = await start(plaintextKey);
    expect(late.statusCode).toBe(409);
    expect(late.json<unknown>()).toMatchObject({ error: { code: "RUN_COMPLETED" } });
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("[SC-KEY-006] scopes identical external IDs to the verified key and refuses revoked keys", async () => {
    const first = await projectWithKey(await workspace());
    const second = await projectWithKey(await workspace());
    const unauthenticated = await start();
    expect(unauthenticated.statusCode).toBe(401);
    expect(unauthenticated.json<unknown>()).toMatchObject({ error: { code: "INVALID_API_KEY" } });
    const firstStart = await start(first.plaintextKey);
    const secondStart = await start(second.plaintextKey);
    expect([firstStart.statusCode, secondStart.statusCode]).toEqual([201, 201]);
    expect(await database.db.testRun.findMany({ select: { projectId: true, runNumber: true } })).toEqual(
      expect.arrayContaining([first, second].map(({ project }) => ({ projectId: project.id, runNumber: 1 }))),
    );
    expect(emit.mock.calls.map(([event]) => event.projectId)).toEqual([first.project.id, second.project.id]);
    await database.db.apiKey.update({ where: { id: second.key.id }, data: { revokedAt: now } });
    const revoked = await start(second.plaintextKey, { ...startBody, externalRunId: "other" });
    expect(revoked.statusCode).toBe(401);
    expect(emit).toHaveBeenCalledTimes(2);
  });

  it("[SC-ING-013] applies one quota across sibling projects, keeps it after deletion, and resets at UTC month end", async () => {
    const owner = await workspace();
    const first = await projectWithKey(owner);
    const second = await projectWithKey(owner, "api");
    const existing = await start(first.plaintextKey, { ...startBody, shardTotal: 2 });
    expect(existing.statusCode).toBe(201);
    await database.db.$executeRaw`
      UPDATE "Organization" SET "runQuotaCount" = 499 WHERE "id" = ${owner.org.id}
    `;
    const next = { ...startBody, externalRunId: "last-slot" };
    const attempts = await overlap([() => start(first.plaintextKey, next), () => start(second.plaintextKey, next)]);
    expect(attempts.map((response) => response.statusCode).sort()).toEqual([201, 429]);
    const refused = attempts.find((response) => response.statusCode === 429);
    expect(refused?.json<unknown>()).toMatchObject({
      error: { code: "QUOTA_EXCEEDED", details: { resetsAt: "2027-02-01T00:00:00.000Z" } },
    });
    const lastRun = await database.db.testRun.findFirstOrThrow({ where: { externalRunId: "last-slot" } });
    await database.db.testRun.delete({ where: { id: lastRun.id } });
    expect((await start(first.plaintextKey, next)).statusCode).toBe(429);
    const join = await start(first.plaintextKey, { ...startBody, shardTotal: 2, shardIndex: 2 });
    expect(join.statusCode).toBe(200);
    now = new Date("2027-02-01T00:00:00Z");
    expect((await start(second.plaintextKey, next)).statusCode).toBe(201);
  });

  it("[SC-ING-020] handles gzip, validates start input, and keeps a committed run when delivery fails", async () => {
    const { plaintextKey, project } = await projectWithKey(await workspace());
    const invalid = await start(plaintextKey, { ...startBody, shardIndex: 2 });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json<unknown>()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    expect(await database.db.testRun.count()).toBe(0);
    emit.mockRejectedValueOnce(new Error("Redis unavailable"));
    const valid = await app.inject({
      method: "POST",
      url: "/api/v1/ingest/runs",
      headers: {
        authorization: `Bearer ${plaintextKey}`,
        "content-type": "application/json",
        "content-encoding": "gzip",
      },
      payload: gzipSync(JSON.stringify(startBody)),
    });
    expect(valid.statusCode).toBe(201);
    expect(await database.db.testRun.count({ where: { projectId: project.id } })).toBe(1);
    expect(logs.join("")).toContain("failed to publish");
  });
});
