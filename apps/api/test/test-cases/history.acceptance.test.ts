import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
let viewer: TestUser;
let outsider: TestUser;
let base: string;
let empty: string;
let siblingPath: string;
let foreignPath: string;

beforeAll(async () => {
  const db = database.db;
  app = await createOrgTestApp(db);
  viewer = await createUser(app, db, "history-viewer@example.test");
  outsider = await createUser(app, db, "other-viewer@example.test");
  const org = await db.organization.create({ data: { name: "History", slug: "history" } });
  const foreignOrg = await db.organization.create({ data: { name: "Separate", slug: "separate" } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
      { orgId: foreignOrg.id, userId: outsider.id, role: "VIEWER" },
    ],
  });
  const project = await db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } });
  const sibling = await db.project.create({ data: { orgId: org.id, name: "API", slug: "api" } });
  const foreign = await db.project.create({ data: { orgId: foreignOrg.id, name: "Other", slug: "other" } });
  const suite = await db.testSuite.create({
    data: { projectId: project.id, filePath: "tests/payment.spec.ts", name: "payments" },
  });
  const referenceTime = new Date("2026-12-05T09:00:00Z");
  const primary = {
    projectId: project.id,
    suiteId: suite.id,
    titlePath: ["checkout", "can pay"],
    runnerProject: "chromium",
    tags: ["@critical"],
    labels: ["payments"],
    lastStatus: "PASSED" as const,
    lastSeenAt: referenceTime,
  };
  const testCase = await db.testCase.create({
    data: { ...primary, identifier: "test-history", title: "can pay" },
  });
  const emptyCase = await db.testCase.create({
    data: { ...primary, identifier: "empty-history", title: "no data" },
  });
  const runs = Array.from({ length: 102 }, (_, i) => {
    const runNumber = i + 1;
    // The two newest results share their timestamp; id resolves the tie.
    const startedAt = new Date(referenceTime.getTime() + Math.min(i, 100) * 1000);
    return {
      id: `run-${runNumber}`,
      projectId: project.id,
      runNumber,
      externalRunId: `report-${runNumber}`,
      branch: runNumber % 2 ? "main" : "feature/payments",
      commitSha: "abcdef0",
      ciProvider: "local",
      runner: "playwright",
      reporterVersion: "1",
      shardTotal: 1,
      startedAt,
      lastActivityAt: startedAt,
    };
  });
  await db.testRun.createMany({ data: runs });
  await db.testResult.createMany({
    data: runs.map((run) => ({
      id: `result-${String(run.runNumber).padStart(3, "0")}`,
      projectId: project.id,
      runId: run.id,
      testCaseId: testCase.id,
      status: run.runNumber === 99 ? "FAILED" : "PASSED",
      retryCount: 0,
      durationMs: run.runNumber * 10,
      shardIndex: 1,
      createdAt: run.startedAt,
      errorMessage: run.runNumber === 99 ? "failed to capture payment" : null,
      stackTrace: run.runNumber === 99 ? "sample failure stack" : null,
    })),
  });
  base = `/api/v1/projects/${project.id}/test-cases/${testCase.id}`;
  empty = `/api/v1/projects/${project.id}/test-cases/${emptyCase.id}`;
  siblingPath = `/api/v1/projects/${sibling.id}/test-cases/${testCase.id}`;
  foreignPath = `/api/v1/projects/${foreign.id}/test-cases/${testCase.id}`;
});

afterAll(async () => {
  await app.close();
});

it("[SC-QRY-004] returns the scoped metadata and a lazy link to the latest failed result", async () => {
  const detail = await callAs(app, viewer, "GET", base);
  expect(detail.statusCode).toBe(200);
  expect(detail.json()).toMatchObject({
    success: true,
    data: {
      title: "can pay",
      titlePath: ["checkout", "can pay"],
      suite: { name: "payments", filePath: "tests/payment.spec.ts" },
      runnerProject: "chromium",
      tags: ["@critical"],
      labels: ["payments"],
      lastStatus: "PASSED",
      flakyState: "STABLE",
      latestFailure: { runId: "run-99", resultId: "result-099" },
    },
  });
  expect(detail.body).not.toMatch(/errorMessage|stackTrace|failed to capture payment/);
  expect((await callAs(app, viewer, "GET", empty)).json()).toMatchObject({ data: { latestFailure: null } });
});

it("[SC-QRY-004] returns the newest bounded results, ordering ties and filtering by exact branch", async () => {
  async function history(path: string) {
    const response = await callAs(app, viewer, "GET", path);
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toMatch(/errorMessage|stackTrace|failed to capture payment/);
    return response.json<{ data: Array<{ id: string; runNumber: number; branch: string; durationMs: number }> }>().data;
  }
  const initial = await history(`${base}/history`);
  expect(initial.map((row) => row.runNumber)).toEqual(Array.from({ length: 20 }, (_, i) => 102 - i));
  expect(initial[0]).toMatchObject({ id: "result-102", branch: "feature/payments", durationMs: 1020 });
  const branch = await history(`${base}/history?branch=feature%2Fpayments&limit=2`);
  expect(branch.map((row) => row.runNumber)).toEqual([102, 100]);
  expect(await history(`${base}/history?branch=feature`)).toEqual([]);
  const max = await history(`${base}/history?limit=100`);
  expect(max).toHaveLength(100);
  expect(max.at(-1)?.runNumber).toBe(3);
  expect(await history(`${empty}/history`)).toEqual([]);
  for (const invalid of ["limit=101", "limit=0", "limit=1.5", "branch=", "branch=%00", "unexpected=yes"]) {
    expect((await callAs(app, viewer, "GET", `${base}/history?${invalid}`)).statusCode).toBe(400);
  }
});

it("[SC-QRY-004] requires a member session and cannot read a case outside the selected project", async () => {
  for (const suffix of ["", "/history"]) {
    expect((await callAs(app, null, "GET", base + suffix)).statusCode).toBe(401);
    expect((await callAs(app, outsider, "GET", base + suffix)).statusCode).toBe(404);
    expect((await callAs(app, viewer, "GET", foreignPath + suffix)).statusCode).toBe(404);
    const absent = await callAs(app, viewer, "GET", siblingPath + suffix);
    expect(absent.statusCode).toBe(404);
    expect(absent.json()).toMatchObject({ error: { code: "NOT_FOUND", message: "Test case not found." } });
  }
});
