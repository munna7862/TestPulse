import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { createRedis } from "../../src/lib/redis";
import { createQueueClient, RUN_COMPLETION_SWEEP_SCHEDULER_ID } from "../../src/queues/registry";
import { dispatchRunCompletion } from "../../src/queues/run-completion";
import { startWorkers } from "../../src/worker";

const database = useTestDatabase();
const redisUrl = process.env.REDIS_URL ?? "";

it("[SC-ING-024] a restarted worker recovers pending completion jobs without queuing a second analysis", async () => {
  const org = await database.db.organization.create({ data: { name: "Org", slug: "org" } });
  const project = await database.db.project.create({ data: { orgId: org.id, name: "Project", slug: "project" } });
  const finishedAt = new Date("2026-12-05T07:00:03Z");
  const run = await database.db.testRun.create({
    data: {
      projectId: project.id,
      runNumber: 1,
      externalRunId: "ci:1",
      branch: "main",
      commitSha: "abcdef0",
      ciProvider: "github",
      runner: "playwright",
      reporterVersion: "1",
      shardTotal: 1,
      shardsCompleted: 1,
      status: "FAILED",
      startedAt: new Date("2026-12-05T07:00:00Z"),
      finishedAt,
      lastActivityAt: finishedAt,
      completionDispatchPending: true,
      completionDomainEvent: "FAILED",
    },
  });
  const suite = await database.db.testSuite.create({
    data: { projectId: project.id, name: "checkout", filePath: "checkout.spec.ts" },
  });
  const testCase = await database.db.testCase.create({
    data: {
      projectId: project.id,
      suiteId: suite.id,
      identifier: "checkout",
      title: "checkout",
      titlePath: ["checkout"],
      lastStatus: "FLAKY",
      lastSeenAt: finishedAt,
    },
  });
  await database.db.testResult.create({
    data: {
      projectId: project.id,
      runId: run.id,
      testCaseId: testCase.id,
      status: "FLAKY",
      retryCount: 1,
      durationMs: 80,
      shardIndex: 1,
    },
  });
  const prefix = `tp-completion-contract-${crypto.randomUUID()}`;
  const redis = createRedis(redisUrl);
  const queue = createQueueClient(redis, prefix);
  const data = { orgId: org.id, projectId: project.id, runId: run.id };
  const saved = () => database.db.testRun.findUniqueOrThrow({ where: { id: run.id } });
  try {
    await expect(
      dispatchRunCompletion(
        database.db,
        {
          async enqueue(name, payload, options) {
            if (name === "run.failed") throw new Error("temporary enqueue failure");
            return await queue.enqueue(name, payload, options);
          },
        },
        data,
      ),
    ).rejects.toThrow("temporary enqueue failure");
    expect((await saved()).completionDispatchPending).toBe(true);
    expect((await queue.queue("flaky-analysis").getJobs(["waiting"])).map(({ id }) => id)).toEqual([
      `flaky-analysis_${run.id}`,
    ]);

    const workers = await startWorkers({ db: database.db, redisUrl, prefix, log: console });
    try {
      expect(await queue.queue("system").getJobScheduler(RUN_COMPLETION_SWEEP_SCHEDULER_ID)).toBeDefined();
      await expect.poll(async () => (await saved()).completionDispatchPending, { timeout: 15_000 }).toBe(false);
      await expect.poll(async () => (await saved()).completionDomainReceivedAt).not.toBeNull();
      const analysisQueue = queue.queue("flaky-analysis");
      const analysisId = `flaky-analysis_${run.id}`;
      await expect
        .poll(async () => (await analysisQueue.getJob(analysisId))?.getState(), { timeout: 15_000 })
        .toBe("completed");
      expect((await analysisQueue.getJobs(["waiting", "active", "completed"])).map(({ id }) => id)).toEqual([
        analysisId,
      ]);
      expect(await database.db.testCase.findUniqueOrThrow({ where: { id: testCase.id } })).toMatchObject({
        flakyState: "SUSPECTED",
        flakyScore: 35,
      });
      const domainJob = await queue.queue("domain-events").getJob(`run.failed_${run.id}`);
      expect(domainJob?.data).toMatchObject(data);
      expect(domainJob?.opts.removeOnFail).toBe(true);
    } finally {
      await workers.close();
    }
  } finally {
    await queue.close();
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length > 0) await redis.del(...keys);
    redis.disconnect();
  }
});
