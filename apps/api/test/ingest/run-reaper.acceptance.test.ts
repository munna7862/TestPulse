import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it, vi } from "vitest";
import { processors } from "../../src/queues/processors";
import { STALE_RUN_AFTER_MS, sweepStaleRuns, timeOutStaleRun } from "../../src/queues/run-reaper";

const database = useTestDatabase();
const now = new Date("2026-12-12T08:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

async function seedProject(slug: string) {
  const org = await database.db.organization.create({ data: { name: slug, slug } });
  const project = await database.db.project.create({ data: { orgId: org.id, name: slug, slug } });
  return { org, project };
}

let runNumber = 0;
async function seedRun(projectId: string, lastActivityAt: Date, status: "RUNNING" | "FAILED" = "RUNNING") {
  runNumber++;
  return await database.db.testRun.create({
    data: {
      projectId,
      runNumber,
      externalRunId: `ci:${runNumber}`,
      branch: "main",
      commitSha: "abcdef0",
      ciProvider: "github",
      runner: "playwright",
      reporterVersion: "1",
      shardTotal: 2,
      shardsCompleted: 1,
      status,
      startedAt: minutesAgo(50),
      lastActivityAt,
    },
  });
}

async function seedResults(projectId: string, runId: string) {
  const suite = await database.db.testSuite.create({ data: { projectId, name: "cart", filePath: "cart.spec.ts" } });
  for (const [identifier, status] of [
    ["adds", "PASSED"],
    ["removes", "FAILED"],
  ] as const) {
    const testCase = await database.db.testCase.create({
      data: {
        projectId,
        suiteId: suite.id,
        identifier,
        title: identifier,
        titlePath: [identifier],
        lastStatus: status,
        lastSeenAt: now,
      },
    });
    await database.db.testResult.create({
      data: { projectId, runId, testCaseId: testCase.id, status, retryCount: 0, durationMs: 10, shardIndex: 1 },
    });
  }
}

it("[SC-ING-014] times out a run idle for 30 minutes once, with its counts, and publishes run:completed once", async () => {
  const { org, project } = await seedProject("reaper");
  const stale = await seedRun(project.id, minutesAgo(31));
  await seedResults(project.id, stale.id);
  const fresh = await seedRun(project.id, minutesAgo(29));
  const finished = await seedRun(project.id, minutesAgo(90), "FAILED");
  const emit = vi.fn().mockResolvedValue({});

  expect(await sweepStaleRuns(database.db, now, { emit })).toBe(1);
  expect(await database.db.testRun.findUniqueOrThrow({ where: { id: stale.id } })).toMatchObject({
    status: "TIMED_OUT",
    finishedAt: minutesAgo(31),
    durationMs: 19 * 60_000,
    totalCount: 2,
    passedCount: 1,
    failedCount: 1,
    completionDispatchPending: false,
    flakyAnalysisPending: false,
    completionDomainEvent: null,
  });
  expect((await database.db.testRun.findUniqueOrThrow({ where: { id: fresh.id } })).status).toBe("RUNNING");
  expect((await database.db.testRun.findUniqueOrThrow({ where: { id: finished.id } })).status).toBe("FAILED");
  expect(emit).toHaveBeenCalledTimes(1);
  expect(emit).toHaveBeenCalledWith({
    type: "run:completed",
    orgId: org.id,
    projectId: project.id,
    occurredAt: now.toISOString(),
    payload: {
      runId: stale.id,
      status: "TIMED_OUT",
      counters: { total: 2, passed: 1, failed: 1, skipped: 0, flaky: 0, quarantinedFailed: 0 },
      durationMs: 19 * 60_000,
    },
  });

  // A later sweep, or one that runs at the same moment, changes nothing and publishes nothing more.
  expect(await sweepStaleRuns(database.db, new Date(now.getTime() + STALE_RUN_AFTER_MS), { emit })).toBe(1);
  expect((await database.db.testRun.findUniqueOrThrow({ where: { id: fresh.id } })).status).toBe("TIMED_OUT");
  expect(emit).toHaveBeenCalledTimes(2);
  expect(await sweepStaleRuns(database.db, new Date(now.getTime() + STALE_RUN_AFTER_MS), { emit })).toBe(0);
  expect(emit).toHaveBeenCalledTimes(2);
});

it("[SC-ING-014] lets only one of two racing reapers time a run out, and skips deleted projects", async () => {
  const { org, project } = await seedProject("race");
  const run = await seedRun(project.id, minutesAgo(45));
  const ref = { orgId: org.id, projectId: project.id, runId: run.id };
  const results = await Promise.all([timeOutStaleRun(database.db, ref, now), timeOutStaleRun(database.db, ref, now)]);
  expect(results.filter((payload) => payload !== null)).toHaveLength(1);

  const deleted = await seedProject("deleted");
  const orphan = await seedRun(deleted.project.id, minutesAgo(45));
  await database.db.project.update({ where: { id: deleted.project.id }, data: { deletedAt: now } });
  await sweepStaleRuns(database.db, now);
  expect((await database.db.testRun.findUniqueOrThrow({ where: { id: orphan.id } })).status).toBe("RUNNING");
});

it("[SC-ING-014] runs as part of the minute sweep, so a worker that slept catches up", async () => {
  const { project } = await seedProject("sweep");
  const run = await seedRun(project.id, minutesAgo(600));
  const emit = vi.fn().mockResolvedValue({});
  await processors["system.run-completion-sweep"](
    {},
    {
      redis: { get: vi.fn(), set: vi.fn(), del: vi.fn() },
      now: () => now,
      db: database.db,
      queue: { enqueue: vi.fn().mockResolvedValue("job") },
      realtime: { emitFlakyStateChange: vi.fn(), emitNotificationNew: vi.fn(), emit },
    },
  );
  expect((await database.db.testRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("TIMED_OUT");
  expect(emit).toHaveBeenCalledTimes(1);
});
