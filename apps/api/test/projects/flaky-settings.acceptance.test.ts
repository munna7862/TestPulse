import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { ProjectService } from "../../src/modules/projects";
import { analyzeCompletedRun } from "../../src/queues/flaky-analysis";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
beforeAll(async () => {
  app = await createOrgTestApp(database.db);
});
afterAll(() => app.close());

async function setup(slug: string) {
  const db = database.db;
  const admin = await createUser(app, db, `${slug}-admin@example.com`);
  const org = await db.organization.create({ data: { name: slug, slug } });
  await db.orgMember.create({ data: { orgId: org.id, userId: admin.id, role: "ADMIN" } });
  const project = await db.project.create({ data: { orgId: org.id, name: slug, slug } });
  const patch = (user: TestUser, body: Record<string, unknown>) =>
    callAs(app, user, "PATCH", `/api/v1/projects/${project.id}`, body);
  return { db, admin, org, project, patch };
}

it("[SC-FLK-011] only a project Admin can change which run evidence the next analysis uses", async () => {
  const { db, admin, org, project, patch } = await setup("flaky-analysis-settings");
  const member = await createUser(app, db, "flaky-settings-member@example.com");
  const outsider = await createUser(app, db, "flaky-settings-outsider@example.com");
  await db.orgMember.create({ data: { orgId: org.id, userId: member.id, role: "MEMBER" } });
  const settings = { flakyWindow: 5, flakyThreshold: 2, trackedBranches: ["release"] };
  expect((await patch(member, settings)).statusCode).toBe(403);
  expect((await patch(outsider, settings)).statusCode).toBe(404);

  const now = new Date("2026-12-10T00:00:00Z");
  const suite = await db.testSuite.create({
    data: { projectId: project.id, name: "Suite", filePath: "suite.spec.ts" },
  });
  const testCase = await db.testCase.create({
    data: {
      projectId: project.id,
      suiteId: suite.id,
      identifier: "case",
      title: "Case",
      titlePath: ["Case"],
      lastStatus: "PASSED",
      lastSeenAt: now,
    },
  });
  async function completedRun(number: number, status: "PASSED" | "FAILED") {
    const time = new Date(now.getTime() + number * 1000);
    const run = await db.testRun.create({
      data: {
        projectId: project.id,
        runNumber: number,
        externalRunId: String(number),
        status,
        branch: "release",
        commitSha: number.toString(16).padStart(7, "0"),
        ciProvider: "github",
        runner: "playwright",
        reporterVersion: "1",
        shardTotal: 1,
        shardsCompleted: 1,
        startedAt: time,
        finishedAt: time,
        lastActivityAt: time,
      },
    });
    await db.testResult.create({
      data: {
        projectId: project.id,
        runId: run.id,
        testCaseId: testCase.id,
        status,
        retryCount: 0,
        durationMs: 10,
        shardIndex: 1,
        createdAt: time,
      },
    });
    return run.id;
  }
  async function stateAfter(runId: string) {
    await analyzeCompletedRun(db, { orgId: org.id, projectId: project.id, runId }, now);
    return (await db.testCase.findUniqueOrThrow({ where: { id: testCase.id } })).flakyState;
  }

  for (const [index, status] of (["PASSED", "PASSED", "FAILED", "FAILED"] as const).entries()) {
    await completedRun(index + 1, status);
  }
  expect(await stateAfter(await completedRun(5, "PASSED"))).toBe("STABLE");
  const saved = await patch(admin, settings);
  expect(saved.statusCode).toBe(200);
  expect(saved.json()).toMatchObject({ data: { ...settings, slug: project.slug, role: "ADMIN" } });
  expect(await stateAfter(await completedRun(6, "PASSED"))).toBe("SUSPECTED");
});

it("[SC-FLK-011] rejects unreachable thresholds, invalid widths and invalid branch lists without partial changes", async () => {
  const { db, admin, project, patch } = await setup("flaky-invalid-settings");
  for (const settings of [
    { flakyWindow: 4 },
    { flakyWindow: 101 },
    { flakyWindow: 5.5 },
    { flakyThreshold: 1 },
    { flakyThreshold: 6 },
    { flakyWindow: 5, flakyThreshold: 5 },
    { trackedBranches: ["main", "main"] },
    { trackedBranches: ["release invalid"] },
    { trackedBranches: Array.from({ length: 21 }, (_, i) => `branch-${i}`) },
  ]) {
    const response = await patch(admin, { ...settings, name: "Not saved" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
  }
  expect(await db.project.findUniqueOrThrow({ where: { id: project.id } })).toMatchObject({
    name: project.name,
    flakyWindow: 10,
    flakyThreshold: 3,
    trackedBranches: ["main"],
  });
  expect((await patch(admin, { flakyWindow: 7, trackedBranches: [] })).statusCode).toBe(200);
  expect((await patch(admin, { flakyThreshold: 5 })).statusCode).toBe(200);
  expect((await patch(admin, { flakyWindow: 5 })).statusCode).toBe(400);
  expect(await db.project.findUniqueOrThrow({ where: { id: project.id } })).toMatchObject({
    flakyWindow: 7,
    flakyThreshold: 5,
    trackedBranches: [],
  });
});

it("[SC-FLK-011] keeps window and threshold coherent under overlapping partial edits", async () => {
  const { db, admin, project, patch } = await setup("flaky-concurrent-settings");
  const original = Object.getOwnPropertyDescriptor(ProjectService.prototype, "update")
    ?.value as ProjectService["update"];
  let arrived = 0;
  let release: () => void = () => undefined;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const spy = vi.spyOn(ProjectService.prototype, "update").mockImplementation(async function (
    this: ProjectService,
    ...args: Parameters<ProjectService["update"]>
  ) {
    if (++arrived === 2) release();
    await Promise.race([barrier, new Promise((resolve) => setTimeout(resolve, 2_000))]);
    return original.apply(this, args);
  });
  try {
    const results = await Promise.all([patch(admin, { flakyWindow: 5 }), patch(admin, { flakyThreshold: 5 })]);
    expect(arrived).toBe(2);
    expect(results.map((response) => response.statusCode).sort()).toEqual([200, 400]);
    const row = await db.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(row.flakyThreshold).toBeLessThan(row.flakyWindow);
  } finally {
    spy.mockRestore();
  }
});
