import { randomUUID } from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { generateApiKeySecret } from "../../src/modules/api-keys/api-keys.service";

// Result batches are stored with one raw INSERT per table (SC-PERF-001). These checks pin that the rows still land
// only in the key's own project, even when another project reports the very same tests at the same time.
const database = useTestDatabase();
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

async function projectWithKey(orgSlug: string, projectSlug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: orgSlug, slug: orgSlug } });
  const user = await db.user.create({ data: { name: "Owner", email: `${orgSlug}-${projectSlug}@example.test` } });
  const project = await db.project.create({ data: { orgId: org.id, name: projectSlug, slug: projectSlug } });
  const { plaintextKey, ...hashed } = generateApiKeySecret();
  await db.apiKey.create({
    data: { ...hashed, orgId: org.id, projectId: project.id, createdById: user.id, name: "CI" },
  });
  return { projectId: project.id, authorization: `Bearer ${plaintextKey}` };
}

async function report(authorization: string, results: Record<string, unknown>[]) {
  const started = await app.inject({
    method: "POST",
    url: "/api/v1/ingest/runs",
    headers: { authorization },
    payload: {
      externalRunId: `github:${randomUUID()}`,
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
  const { runId } = started.json<{ data: { runId: string } }>().data;
  const response = await app.inject({
    method: "POST",
    url: `/api/v1/ingest/runs/${runId}/results`,
    headers: { authorization },
    payload: { batchId: randomUUID(), shardIndex: 1, results },
  });
  expect(response.statusCode).toBe(200);
  return runId;
}

it("[SC-SEC-001] keeps the same tests reported by two workspaces in their own projects", async () => {
  const { db } = database;
  const mine = await projectWithKey("tenant-a", "web");
  const theirs = await projectWithKey("tenant-b", "web");
  const results = ["opens checkout", "pays by card"].map((title) => ({
    filePath: "tests/checkout.spec.ts",
    titlePath: ["Checkout", title],
    runnerProject: "chromium",
    status: "passed",
    retryCount: 0,
    durationMs: 12,
    tags: ["@smoke"],
  }));

  const [myRun, theirRun] = await Promise.all([
    report(mine.authorization, results),
    report(theirs.authorization, results),
  ]);

  for (const [{ projectId }, runId] of [
    [mine, myRun],
    [theirs, theirRun],
  ] as const) {
    const cases = await db.testCase.findMany({
      where: { projectId },
      select: { id: true, tags: true, projectId: true },
    });
    expect(cases).toHaveLength(2);
    expect(cases.every((testCase) => testCase.tags.includes("@smoke"))).toBe(true);
    const stored = await db.testResult.findMany({ where: { runId }, select: { projectId: true, testCaseId: true } });
    expect(stored).toHaveLength(2);
    expect(stored.every((row) => row.projectId === projectId)).toBe(true);
    expect(new Set(stored.map((row) => row.testCaseId))).toEqual(new Set(cases.map((testCase) => testCase.id)));
  }
  // Same fingerprints, separate rows: neither workspace can see or reuse the other's cases.
  const mineIds = (await db.testCase.findMany({ where: { projectId: mine.projectId } })).map(({ id }) => id);
  const theirIds = (await db.testCase.findMany({ where: { projectId: theirs.projectId } })).map(({ id }) => id);
  expect(mineIds.some((id) => theirIds.includes(id))).toBe(false);
});

it("[SC-SEC-001] refuses a result row that points at another project's test case", async () => {
  const { db } = database;
  const mine = await projectWithKey("tenant-c", "api");
  const theirs = await projectWithKey("tenant-d", "api");
  const theirRun = await report(theirs.authorization, [
    {
      filePath: "tests/orders.spec.ts",
      titlePath: ["Orders", "lists orders"],
      status: "passed",
      retryCount: 0,
      durationMs: 9,
    },
  ]);
  const myRun = await report(mine.authorization, [
    { filePath: "tests/own.spec.ts", titlePath: ["Own", "test"], status: "passed", retryCount: 0, durationMs: 9 },
  ]);
  const foreignCase = await db.testCase.findFirstOrThrow({ where: { projectId: theirs.projectId } });

  // The composite foreign key (projectId, testCaseId) rejects a cross-project link at the database itself.
  await expect(
    db.$executeRaw`
      INSERT INTO "TestResult" ("id", "projectId", "runId", "testCaseId", "status", "retryCount", "durationMs", "shardIndex")
      VALUES (${randomUUID()}, ${mine.projectId}, ${myRun}, ${foreignCase.id}, 'PASSED', 0, 1, 1)
    `,
  ).rejects.toThrow(/foreign key/iu);
  expect(await db.testResult.count({ where: { runId: theirRun } })).toBe(1);
});
