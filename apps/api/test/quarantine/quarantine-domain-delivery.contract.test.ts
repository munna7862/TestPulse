import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { createRedis } from "../../src/lib/redis";
import { processors } from "../../src/queues/processors";
import { createQueueClient } from "../../src/queues/registry";
import { startWorkers } from "../../src/worker";
import { prepareDomainEvents } from "./domain-delivery-fixture";

const database = useTestDatabase();
const receivedAt = new Date("2026-12-11T06:00:00Z");

it("[SC-QUA-034] reconstructs a lost Redis job once and does not replay completed receipts", async () => {
  const { db } = database;
  const { scope, opening, closing } = await prepareDomainEvents(db, "redis-recovery");
  const redisUrl = process.env.REDIS_URL ?? "";
  const redis = createRedis(redisUrl);
  const prefix = `tp-quarantine-contract-${crypto.randomUUID()}`;
  const queue = createQueueClient(redis, prefix);
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const openJob = `quarantine.created_${opening.id}`;
  const closeJob = `quarantine.closed_${closing.id}`;
  const domain = queue.queue("domain-events");
  const sweep = () => processors["system.run-completion-sweep"]({}, { db, queue, redis, now: () => receivedAt });
  const audit = (id: string) => db.quarantineTransition.findUniqueOrThrow({ where: { id } });
  let stop: (() => Promise<void>) | undefined;

  try {
    await sweep();
    expect((await audit(opening.id)).domainReceivedAt).toBeNull();
    const lost = await domain.getJob(openJob);
    if (!lost) throw new Error("Expected an opening job in Redis before removing it.");
    expect(await lost.getState()).toBe("waiting");
    expect(lost.data).toEqual({ ...scope, eventId: opening.id });
    expect(lost.opts.removeOnFail).toBe(true);
    await lost.remove();
    expect(await domain.getJob(openJob)).toBeUndefined();

    stop = (await startWorkers({ db, redisUrl, prefix, now: () => receivedAt, log })).close;
    await Promise.all([sweep(), sweep()]);
    for (const [id, jobId] of [
      [opening.id, openJob],
      [closing.id, closeJob],
    ] as const) {
      await expect.poll(async () => (await domain.getJob(jobId))?.getState(), { timeout: 15_000 }).toBe("completed");
      expect((await audit(id)).domainReceivedAt).toEqual(receivedAt);
      expect((await domain.getJob(jobId))?.data).toEqual({ ...scope, eventId: id });
    }
    expect((await domain.getJobs(["waiting", "active", "completed"])).map(({ id }) => id).sort()).toEqual(
      [openJob, closeJob].sort(),
    );

    await (await domain.getJob(openJob))?.remove();
    await (await domain.getJob(closeJob))?.remove();
    await sweep();
    expect(await domain.getJobs(["waiting", "active", "completed"])).toEqual([]);
  } finally {
    await stop?.();
    await queue.close();
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length > 0) await redis.del(...keys);
    redis.disconnect();
  }
});
