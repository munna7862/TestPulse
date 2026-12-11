import { useTestDatabase } from "@testpulse/db/testing";
import { RunSummaryResponseSchema } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { generateApiKeySecret } from "../../src/modules/api-keys/api-keys.service";
import { MemoryRateLimitStore } from "../../src/modules/auth/rate-limiter";

const database = useTestDatabase();
const appUrl = "https://testpulse.example";
let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({
    env: loadApiEnv({ NODE_ENV: "test", APP_URL: appUrl }),
    db: database.db,
    rateLimitStore: new MemoryRateLimitStore(),
  });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
});

async function tenant(slug: string, orgId?: string) {
  const { db } = database;
  if (!orgId) orgId = (await db.organization.create({ data: { slug: slug + "-org", name: slug } })).id;
  const project = await db.project.create({ data: { orgId, slug, name: slug } });
  const user = await db.user.create({ data: { name: "Owner", email: `${project.id}@example.test` } });
  const { plaintextKey, ...hashed } = generateApiKeySecret();
  const key = await db.apiKey.create({
    data: { ...hashed, orgId, projectId: project.id, createdById: user.id, name: "CI" },
  });
  return { authorization: `Bearer ${plaintextKey}`, orgId, projectId: project.id, keyId: key.id };
}

type Reported = { title: string; status: "passed" | "failed" | "skipped" | "flaky"; file?: string };

async function run(authorization: string, reported: Reported[]) {
  const started = await app.inject({
    method: "POST",
    url: "/api/v1/ingest/runs",
    headers: { authorization },
    payload: {
      externalRunId: crypto.randomUUID(),
      branch: "main",
      commitSha: "abcdef0",
      ciProvider: "github",
      shardIndex: 1,
      shardTotal: 1,
      runner: { name: "playwright" },
      reporterVersion: "1.0.0",
      startedAt: "2026-12-11T08:00:00Z",
    },
  });
  expect(started.statusCode).toBe(201);
  const runId = started.json<{ data: { runId: string } }>().data.runId;
  const posted = await app.inject({
    method: "POST",
    url: `/api/v1/ingest/runs/${runId}/results`,
    headers: { authorization },
    payload: {
      batchId: crypto.randomUUID(),
      shardIndex: 1,
      results: reported.map(({ title, status, file }) => ({
        filePath: file ?? "tests/checkout.spec.ts",
        titlePath: [title],
        status,
        retryCount: status === "flaky" ? 1 : 0,
        durationMs: 5,
      })),
    },
  });
  expect(posted.statusCode).toBe(200);
  return runId;
}

async function finish(authorization: string, runId: string, outcome = "failed") {
  const done = await app.inject({
    method: "POST",
    url: `/api/v1/ingest/runs/${runId}/complete`,
    headers: { authorization },
    payload: { shardIndex: 1, outcome, finishedAt: "2026-12-11T08:01:30Z" },
  });
  expect(done.statusCode).toBe(200);
}

function summary(authorization: string | undefined, runId: string) {
  return app.inject({
    method: "GET",
    url: `/api/v1/ingest/runs/${runId}/summary`,
    headers: authorization ? { authorization } : {},
  });
}

it("[SC-ING-025] summarizes a run with new, quarantined and flaky tests and dashboard links", async () => {
  const { db } = database;
  const key = await tenant("summary-web");
  const earlier = await run(key.authorization, [
    { title: "still broken", status: "failed" },
    { title: "regressed", status: "passed" },
    { title: "known issue", status: "failed" },
  ]);
  await finish(key.authorization, earlier);
  await db.testCase.updateMany({
    where: { projectId: key.projectId, title: "known issue" },
    data: { isQuarantined: true },
  });

  const runId = await run(key.authorization, [
    { title: "still broken", status: "failed" },
    { title: "regressed", status: "failed" },
    { title: "brand new", status: "failed", file: "tests/cart.spec.ts" },
    { title: "known issue", status: "failed" },
    { title: "retried", status: "flaky" },
    { title: "fine", status: "passed" },
    { title: "later", status: "skipped" },
  ]);
  await finish(key.authorization, runId);

  const response = await summary(key.authorization, runId);
  expect(response.statusCode).toBe(200);
  expect(response.headers["cache-control"]).toBe("private, no-store");
  const { data } = RunSummaryResponseSchema.parse(response.json());
  const cases = await db.testCase.findMany({ where: { projectId: key.projectId }, select: { id: true, title: true } });
  const url = (title: string) =>
    `${appUrl}/o/summary-web-org/p/summary-web/tests/${cases.find((testCase) => testCase.title === title)?.id}`;

  expect(data).toEqual({
    runId,
    runNumber: 2,
    status: "FAILED",
    counters: { total: 7, passed: 1, failed: 4, skipped: 1, flaky: 1, quarantinedFailed: 1 },
    durationMs: 90_000,
    newFailures: [
      { title: "brand new", filePath: "tests/cart.spec.ts", testCaseUrl: url("brand new") },
      { title: "regressed", filePath: "tests/checkout.spec.ts", testCaseUrl: url("regressed") },
    ],
    quarantinedFailures: [
      { title: "known issue", filePath: "tests/checkout.spec.ts", testCaseUrl: url("known issue") },
    ],
    flaky: [{ title: "retried", filePath: "tests/checkout.spec.ts", testCaseUrl: url("retried") }],
    dashboardUrl: `${appUrl}/o/summary-web-org/p/summary-web/runs/2`,
  });
});

it("[SC-ING-025] caps each list at 50 and reports a running run without a duration", async () => {
  const key = await tenant("summary-large");
  const reported = Array.from({ length: 60 }, (_, index) => ({
    title: `failure ${String(index).padStart(2, "0")}`,
    status: "failed" as const,
  }));
  const runId = await run(key.authorization, reported);

  const { data } = RunSummaryResponseSchema.parse((await summary(key.authorization, runId)).json());
  expect(data.status).toBe("RUNNING");
  expect(data.durationMs).toBeUndefined();
  expect(data.counters.failed).toBe(60);
  expect(data.newFailures).toHaveLength(50);
  expect(data.newFailures[0]?.title).toBe("failure 00");
  expect(data.newFailures[49]?.title).toBe("failure 49");
});

it("[SC-ING-025] hides runs outside the key's project and refuses missing or revoked keys", async () => {
  const { db } = database;
  const key = await tenant("summary-owner");
  const sibling = await tenant("summary-sibling", key.orgId);
  const stranger = await tenant("summary-stranger");
  const runId = await run(key.authorization, [{ title: "only", status: "passed" }]);

  for (const other of [sibling, stranger]) {
    const response = await summary(other.authorization, runId);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: "RUN_NOT_FOUND" } });
  }
  expect((await summary(key.authorization, crypto.randomUUID())).statusCode).toBe(404);
  expect((await summary(undefined, runId)).statusCode).toBe(401);

  await db.apiKey.update({ where: { id: key.keyId }, data: { revokedAt: new Date() } });
  expect((await summary(key.authorization, runId)).json()).toMatchObject({ error: { code: "INVALID_API_KEY" } });
});
