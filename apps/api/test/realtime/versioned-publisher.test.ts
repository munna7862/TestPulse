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
  const resolveVersion = vi
    .fn<(orgId: string, projectId: string) => Promise<number | null>>()
    .mockResolvedValueOnce(0)
    .mockResolvedValueOnce(2)
    .mockResolvedValueOnce(null);
  const publish = vi.fn<(channel: string, packet: Buffer) => Promise<number>>().mockResolvedValue(1);
  const publisher = createVersionedRealtimePublisher(publish, resolveVersion);
  await publisher.emit(event);
  await publisher.emit(event);
  await publisher.emit(event);
  expect(publish.mock.calls.map(([channel]) => channel)).toEqual([
    `socket.io#/#project:${projectId}:v0#`,
    `socket.io#/#project:${projectId}:v2#`,
  ]);
  expect(resolveVersion.mock.calls).toEqual(Array.from({ length: 3 }, () => [orgId, projectId]));
});

it("validates lean quarantine events and publishes only to a current project room", async () => {
  const resolve = vi
    .fn<(orgId: string, projectId: string) => Promise<number | null>>()
    .mockResolvedValueOnce(3)
    .mockResolvedValueOnce(null);
  const publish = vi.fn<(channel: string, packet: Buffer) => Promise<number>>().mockResolvedValue(1);
  const publisher = createVersionedRealtimePublisher(publish, resolve);
  const quarantine = {
    orgId,
    projectId,
    occurredAt: event.occurredAt,
    payload: { quarantineId: event.payload.runId, testCaseId: event.payload.runId, status: "ACTIVE" as const },
  };
  const privatePayload = { ...quarantine, payload: { ...quarantine.payload, reason: "PRIVATE" } };
  await expect(publisher.emitQuarantineChange(privatePayload)).rejects.toThrow();
  await expect(publisher.emitQuarantineChange(quarantine)).resolves.toBe(true);
  await expect(publisher.emitQuarantineChange(quarantine)).resolves.toBe(false);
  expect(resolve.mock.calls).toEqual([
    [orgId, projectId],
    [orgId, projectId],
  ]);
  expect(publish.mock.calls.map(([channel]) => channel)).toEqual([`socket.io#/#project:${projectId}:v3#`]);
});

it("allows lean annotation events only in the live project's current room", async () => {
  const resolve = vi
    .fn<(orgId: string, projectId: string) => Promise<number | null>>()
    .mockResolvedValueOnce(7)
    .mockResolvedValueOnce(null);
  const publish = vi.fn<(channel: string, packet: Buffer) => Promise<number>>().mockResolvedValue(1);
  const publisher = createVersionedRealtimePublisher(publish, resolve);
  const input = {
    orgId,
    projectId,
    occurredAt: event.occurredAt,
    payload: { annotationId: event.payload.runId, testCaseId: projectId, authorId: orgId },
  };
  await expect(
    publisher.emitAnnotationCreated({
      ...input,
      payload: { ...input.payload, body: "not on the bus" },
    } as typeof input),
  ).rejects.toThrow();
  await expect(publisher.emitAnnotationCreated(input)).resolves.toBe(true);
  await expect(publisher.emitAnnotationCreated(input)).resolves.toBe(false);
  expect(resolve.mock.calls).toEqual([
    [orgId, projectId],
    [orgId, projectId],
  ]);
  expect(publish.mock.calls.map(([channel]) => channel)).toEqual([`socket.io#/#project:${projectId}:v7#`]);
});
