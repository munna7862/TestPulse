import { RunRealtimeEventSchema } from "@testpulse/shared";
import { describe, expect, it, vi } from "vitest";
import { RealtimePublisher } from "../../src/realtime/publisher";

const projectId = "01950000-0000-7000-8000-000000000010";
const orgId = "01950000-0000-7000-8000-000000000020";
const runId = "01950000-0000-7000-8000-000000000030";
const occurredAt = "2026-11-29T09:00:00.000Z";
const counters = { total: 1, passed: 1, failed: 0, skipped: 0, flaky: 0, quarantinedFailed: 0 };
const result = { testCaseId: runId, title: "A test", status: "PASSED", durationMs: 3, quarantined: false } as const;
const started = {
  projectId,
  orgId,
  occurredAt,
  type: "run:started",
  payload: { runId, runNumber: 1, branch: "main", commitSha: "1234567", startedAt: occurredAt, shardTotal: 1 },
} as const;
const progress = {
  projectId,
  orgId,
  occurredAt,
  type: "run:progress" as const,
  payload: { runId, counters, results: [result] },
};
const completed = {
  projectId,
  orgId,
  occurredAt,
  type: "run:completed",
  payload: { runId, counters, status: "PASSED", durationMs: 20 },
} as const;

describe("run event publishing", () => {
  it("[SC-RT-010] stamps and sends each lifecycle event once to its project channel", async () => {
    const publish = vi.fn<(channel: string, packet: Buffer) => Promise<number>>().mockResolvedValue(1);
    const publisher = new RealtimePublisher({ publish });
    const events = [started, progress, completed, { ...started, projectId: runId }];
    const envelopes = await Promise.all(events.map((event) => publisher.emit(event)));

    expect(new Set(envelopes.map(({ eventId }) => eventId)).size).toBe(4);
    expect(publish).toHaveBeenCalledTimes(4);
    for (const [index, event] of events.entries()) {
      const envelope = RunRealtimeEventSchema.parse(envelopes[index]);
      expect(envelope.eventId).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
      expect(envelope).toEqual({ ...event, eventId: envelope.eventId, version: 1 });
      expect(publish).toHaveBeenNthCalledWith(index + 1, `socket.io#/#project:${event.projectId}#`, expect.any(Buffer));
    }
  });

  it("[SC-RT-010] rejects invalid identity, extra fields, and oversized progress events before publishing", async () => {
    const publish = vi.fn<(channel: string, packet: Buffer) => Promise<number>>().mockResolvedValue(1);
    const publisher = new RealtimePublisher({ publish });
    const invalidEvents = [
      { ...started, projectId: "" },
      { ...started, payload: { ...started.payload, runNumber: 0 } },
      { ...progress, payload: { ...progress.payload, results: [{ ...result, stackTrace: "private" }] } },
      { ...progress, payload: { ...progress.payload, results: Array<typeof result>(1001).fill(result) } },
      { ...completed, outcome: "private" },
    ];

    for (const event of invalidEvents) {
      await expect(publisher.emit(event)).rejects.toThrow();
    }
    expect(publish).not.toHaveBeenCalled();
  });

  it("[SC-RT-010] propagates the Redis error for its own publication during concurrent sends", async () => {
    const failure = new Error("Redis unavailable");
    const publish = vi.fn<(channel: string, packet: Buffer) => Promise<number>>();
    let rejectFirst: () => void = () => undefined;
    const first = new Promise<number>((_resolve, reject) => {
      rejectFirst = () => reject(failure);
    });
    publish.mockReturnValueOnce(first).mockResolvedValueOnce(1);
    const publisher = new RealtimePublisher({ publish });
    const failed = expect(publisher.emit(started)).rejects.toBe(failure);

    try {
      await expect(publisher.emit(progress)).resolves.toMatchObject({ type: "run:progress" });
    } finally {
      rejectFirst();
      await failed;
    }
  });
});
