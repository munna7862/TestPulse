import type { PrismaClient } from "@testpulse/db";
import { expect, it, vi } from "vitest";
import { createVersionedRealtimePublisher } from "../../src/realtime/publisher";

const projectId = "4adbb55e-6514-430e-a862-26c0721889dd";
const orgId = "8740563a-03f5-4dba-9580-ff410161bcf6";
const event = {
  orgId,
  projectId,
  occurredAt: "2026-12-09T12:00:00.000Z",
  type: "run:started" as const,
  payload: {
    runId: "4d72f905-7576-45ff-9c52-7e2f3c3783db",
    runNumber: 1,
    branch: "main",
    commitSha: "1234567",
    startedAt: "2026-12-09T12:00:00.000Z",
  },
};

it("uses only the live project's current version, never the stale room", async () => {
  const findFirst = vi
    .fn()
    .mockResolvedValueOnce({ org: { realtimeAccessVersion: 1 } })
    .mockResolvedValueOnce({ org: { realtimeAccessVersion: 2 } })
    .mockResolvedValueOnce(null);
  const db = { project: { findFirst } } as unknown as Pick<PrismaClient, "project">;
  const publish = vi.fn<(channel: string, packet: Buffer) => Promise<number>>().mockResolvedValue(1);
  const publisher = createVersionedRealtimePublisher(publish, db);
  await publisher.emit(event);
  await publisher.emit(event);
  await publisher.emit(event);
  expect(publish.mock.calls.map(([channel]) => channel)).toEqual([
    `socket.io#/#project:${projectId}:v1#`,
    `socket.io#/#project:${projectId}:v2#`,
  ]);
  expect(findFirst).toHaveBeenCalledWith({
    where: { id: projectId, orgId, deletedAt: null, org: { deletedAt: null } },
    select: { org: { select: { realtimeAccessVersion: true } } },
  });
});
