import { expect, it } from "vitest";
import { createRedis } from "../../src/lib/redis";
import { RealtimePublisher } from "../../src/realtime/publisher";

it("[SC-RT-010] publishes the Socket.IO run event packet through Redis Pub/Sub", async () => {
  const url = process.env.REDIS_URL ?? "";
  const redis = createRedis(url);
  const subscriber = createRedis(url);
  const projectId = crypto.randomUUID();
  const runId = crypto.randomUUID();
  const channel = `socket.io#/#project:${projectId}#`;
  const packets: Buffer[] = [];
  subscriber.on("messageBuffer", (_channel: Buffer, packet: Buffer) => packets.push(packet));

  try {
    await subscriber.subscribe(channel);
    const publisher = new RealtimePublisher(redis);
    const occurredAt = "2026-11-29T09:00:00.000Z";
    const event = await publisher.emit({
      type: "run:started",
      projectId,
      orgId: crypto.randomUUID(),
      occurredAt,
      payload: { runId, runNumber: 1, branch: "main", commitSha: "1234567", startedAt: occurredAt, shardTotal: 1 },
    });

    await expect.poll(() => packets.length).toBe(1);
    expect(packets[0]?.includes("run:started")).toBe(true);
    expect(packets[0]?.includes(runId)).toBe(true);
    expect(packets[0]?.includes(event.eventId)).toBe(true);
  } finally {
    subscriber.disconnect();
    redis.disconnect();
  }
});
