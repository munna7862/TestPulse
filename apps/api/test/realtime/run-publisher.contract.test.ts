import { decode } from "@msgpack/msgpack";
import { expect, it } from "vitest";
import { createRedis } from "../../src/lib/redis";
import { RealtimePublisher } from "../../src/realtime/publisher";

it("[SC-RT-010] publishes complete Socket.IO lifecycle packets through Redis Pub/Sub", async () => {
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
    const context = { projectId, orgId: crypto.randomUUID(), occurredAt };
    const counters = { total: 1, passed: 1, failed: 0, skipped: 0, flaky: 0, quarantinedFailed: 0 };
    const events = [
      await publisher.emit({
        ...context,
        type: "run:started",
        payload: { runId, runNumber: 1, branch: "main", commitSha: "1234567", startedAt: occurredAt },
      }),
      await publisher.emit({
        ...context,
        type: "run:progress",
        payload: {
          runId,
          counters,
          results: [{ testCaseId: crypto.randomUUID(), title: "Test", status: "PASSED", durationMs: 5 }],
        },
      }),
      await publisher.emit({
        ...context,
        type: "run:completed",
        payload: { runId, status: "PASSED", counters, durationMs: 10 },
      }),
    ];

    await expect.poll(() => packets.length).toBe(events.length);
    expect(packets.map((packet) => decode(packet))).toEqual(
      events.map((event) => [
        "emitter",
        { type: 2, nsp: "/", data: [event.type, event] },
        { rooms: [`project:${projectId}`], except: [], flags: {} },
      ]),
    );
  } finally {
    subscriber.disconnect();
    redis.disconnect();
  }
});
