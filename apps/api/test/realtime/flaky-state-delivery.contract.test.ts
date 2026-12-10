import { decode } from "@msgpack/msgpack";
import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { createRedis } from "../../src/lib/redis";
import { analyzeCompletedRun } from "../../src/queues/flaky-analysis";
import { createQueueClient } from "../../src/queues/registry";
import { startWorkers } from "../../src/worker";

const database = useTestDatabase();
const occurredAt = new Date("2026-12-10T12:00:00Z");

it("[SC-FLK-009] publishes one committed state change in the current room and records its internal domain receipt", async () => {
  const db = database.db;
  const org = await db.organization.create({ data: { name: "Events", slug: "events", realtimeAccessVersion: 2 } });
  const project = await db.project.create({
    data: { orgId: org.id, name: "Web", slug: "web" },
  });
  const suite = await db.testSuite.create({
    data: { projectId: project.id, name: "Checkout", filePath: "checkout.spec.ts" },
  });
  const testCase = await db.testCase.create({
    data: {
      projectId: project.id,
      suiteId: suite.id,
      identifier: "checkout",
      title: "Checkout",
      titlePath: ["Checkout"],
      lastStatus: "FLAKY",
      lastSeenAt: occurredAt,
    },
  });
  const run = await db.testRun.create({
    data: {
      projectId: project.id,
      status: "PASSED",
      runNumber: 1,
      externalRunId: "completed",
      branch: "main",
      commitSha: "abcdef0",
      ciProvider: "local",
      runner: "playwright",
      reporterVersion: "1",
      shardTotal: 1,
      startedAt: occurredAt,
      finishedAt: occurredAt,
      lastActivityAt: occurredAt,
    },
  });
  await db.testResult.create({
    data: {
      projectId: project.id,
      runId: run.id,
      testCaseId: testCase.id,
      status: "FLAKY",
      retryCount: 1,
      durationMs: 10,
      shardIndex: 1,
    },
  });
  const ctx = { orgId: org.id, projectId: project.id, runId: run.id };
  await analyzeCompletedRun(db, ctx, occurredAt);
  const event = await db.flakyStateChange.findFirstOrThrow({
    where: { projectId: project.id, testCaseId: testCase.id },
  });
  const redisUrl = process.env.REDIS_URL ?? "";
  const prefix = `tp-flaky-outbox-${crypto.randomUUID()}`;
  const subscriber = createRedis(redisUrl);
  const redis = createRedis(redisUrl);
  const queue = createQueueClient(redis, prefix);
  const room = `project:${project.id}:v2`;
  const packets: Array<[Buffer, Buffer]> = [];
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined };
  subscriber.on("messageBuffer", (channel: Buffer, packet: Buffer) => packets.push([channel, packet]));
  let close: (() => Promise<void>) | undefined;
  try {
    await subscriber.subscribe(`socket.io#/#${room}#`, `socket.io#/#project:${project.id}:v1#`);
    const worker = await startWorkers({ db, redisUrl, prefix, now: () => occurredAt, log });
    close = worker.close;
    const saved = () => db.flakyStateChange.findUniqueOrThrow({ where: { id: event.id } });
    const sweep = async () => {
      const id = await queue.enqueue("system.run-completion-sweep", {});
      await expect
        .poll(async () => (await queue.queue("system").getJob(id))?.getState(), { timeout: 15_000 })
        .toBe("completed");
    };
    await Promise.all([sweep(), sweep()]);
    await expect.poll(async () => (await saved()).domainReceivedAt, { timeout: 15_000 }).not.toBeNull();
    await expect.poll(() => packets.length).toBe(1);
    expect((await saved()).realtimePublishedAt).toEqual(occurredAt);
    const realtimeJob = await queue.queue("system").getJob(`test.flaky_realtime_${event.id}`);
    expect(realtimeJob?.opts.removeOnFail).toBe(true);
    const domainQueue = queue.queue("domain-events");
    const queued = await domainQueue.getJob(`test.flaky_detected_${event.id}`);
    expect(queued?.data).toEqual({ eventId: event.id, orgId: org.id, projectId: project.id });
    expect(packets.map(([channel, packet]) => [channel.toString(), decode(packet)])).toEqual([
      [
        `socket.io#/#${room}#`,
        [
          "emitter",
          {
            type: 2,
            nsp: "/",
            data: [
              "testcase:flaky-changed",
              {
                eventId: event.id,
                version: 1,
                type: "testcase:flaky-changed",
                occurredAt: occurredAt.toISOString(),
                orgId: org.id,
                projectId: project.id,
                payload: { testCaseId: testCase.id, flakyState: "SUSPECTED", flakyScore: 35 },
              },
            ],
          },
          { rooms: [room], except: [], flags: {} },
        ],
      ],
    ]);
    await analyzeCompletedRun(db, ctx, occurredAt);
    await sweep();
    expect(await db.flakyStateChange.count({ where: { projectId: project.id } })).toBe(1);
    expect(await domainQueue.getJobs(["waiting", "active", "completed"])).toHaveLength(1);
    expect(packets).toHaveLength(1);
  } finally {
    await close?.();
    await queue.close();
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length > 0) await redis.del(...keys);
    redis.disconnect();
    subscriber.disconnect();
  }
});
