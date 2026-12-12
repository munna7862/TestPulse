import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { createRedis } from "../../src/lib/redis";
import {
  createQueueClient,
  DAILY_METRICS_CRON,
  DAILY_METRICS_SCHEDULER_ID,
  RETENTION_SWEEP_CRON,
  RETENTION_SWEEP_SCHEDULER_ID,
  NOTIFICATION_CLEANUP_SCHEDULER_ID,
  QUARANTINE_SLA_SWEEP_SCHEDULER_ID,
  RUN_COMPLETION_SWEEP_SCHEDULER_ID,
} from "../../src/queues/registry";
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
      expect(await queue.queue("system").getJobScheduler(QUARANTINE_SLA_SWEEP_SCHEDULER_ID)).toBeDefined();
      expect(await queue.queue("system").getJobScheduler(NOTIFICATION_CLEANUP_SCHEDULER_ID)).toBeDefined();
      expect(await queue.queue("system").getJobScheduler(DAILY_METRICS_SCHEDULER_ID)).toMatchObject({
        pattern: DAILY_METRICS_CRON,
        tz: "UTC",
      });
      expect(await queue.queue("system").getJobScheduler(RETENTION_SWEEP_SCHEDULER_ID)).toMatchObject({
        pattern: RETENTION_SWEEP_CRON,
        tz: "UTC",
      });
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

it("[SC-FLK-013] reconstructs a lost acknowledged analysis job without replaying domain events", async () => {
  const db = database.db;
  const org = await db.organization.create({ data: { name: "Recovery", slug: "recovery" } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Project", slug: "project" } });
  const now = new Date("2026-12-10T00:00:00Z");
  const run = await db.testRun.create({
    data: {
      projectId: project.id,
      runNumber: 1,
      externalRunId: "lost-job",
      branch: "main",
      commitSha: "abcdef0",
      ciProvider: "github",
      runner: "playwright",
      reporterVersion: "1",
      shardTotal: 1,
      shardsCompleted: 1,
      status: "FAILED",
      startedAt: now,
      finishedAt: now,
      lastActivityAt: now,
      flakyAnalysisPending: true,
      completionDomainEvent: "FAILED",
      completionDomainReceivedAt: now,
      completionDispatchPending: false,
    },
  });
  const suite = await db.testSuite.create({
    data: { projectId: project.id, name: "Checkout", filePath: "checkout.spec.ts" },
  });
  const testCase = await db.testCase.create({
    data: {
      projectId: project.id,
      suiteId: suite.id,
      identifier: "checkout",
      title: "checkout",
      titlePath: ["checkout"],
      lastStatus: "FLAKY",
      lastSeenAt: now,
    },
  });
  await db.testResult.create({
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
  const prefix = `tp-analysis-catchup-${crypto.randomUUID()}`;
  const redis = createRedis(redisUrl);
  const queue = createQueueClient(redis, prefix);
  const jobId = `flaky-analysis_${run.id}`;
  const analysis = queue.queue("flaky-analysis");
  const saved = () => db.testRun.findUniqueOrThrow({ where: { id: run.id } });
  try {
    await queue.enqueue("flaky-analysis", { orgId: org.id, projectId: project.id, runId: run.id }, { jobId });
    const queued = await analysis.getJob(jobId);
    if (!queued) throw new Error("Analysis was not queued before simulating its loss");
    expect(queued.opts.removeOnFail).toBe(true);
    await queued.remove();
    expect(await analysis.getJob(jobId)).toBeUndefined();
    expect((await saved()).flakyAnalysisPending).toBe(true);
    const workers = await startWorkers({ db, redisUrl, prefix, log: console });
    try {
      await queue.enqueue("system.run-completion-sweep", {});
      await expect.poll(async () => (await analysis.getJob(jobId))?.getState(), { timeout: 15_000 }).toBe("completed");
      expect((await saved()).flakyAnalysisPending).toBe(false);
      expect(await db.testCase.findUniqueOrThrow({ where: { id: testCase.id } })).toMatchObject({
        flakyState: "SUSPECTED",
        flakyScore: 35,
      });
      expect(await queue.queue("domain-events").getJob(`run.failed_${run.id}`)).toBeUndefined();
      const recovered = await analysis.getJob(jobId);
      if (!recovered) throw new Error("Recovered analysis job was not retained");
      await recovered.remove();
      const swept = await queue.enqueue("system.run-completion-sweep", {});
      await expect.poll(async () => (await queue.queue("system").getJob(swept))?.getState()).toBe("completed");
      expect(await analysis.getJob(jobId)).toBeUndefined();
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
