import { afterEach, expect, it, vi } from "vitest";
import { watchProject, watchProjectRuns } from "./project-realtime";
import { realtimeStatus } from "./realtime-status";

const projectId = "01950000-0000-7000-8000-000000000101";
const orgId = "01950000-0000-7000-8000-000000000001";
const now = "2026-12-09T14:00:00.000Z";

const { createSocket, request } = vi.hoisted(() => ({
  createSocket: vi.fn(),
  request: vi.fn<(options: { signal: AbortSignal }) => Promise<{ ticket: string }>>(),
}));
vi.mock("socket.io-client", () => ({ io: createSocket }));
vi.mock("./api-client", () => ({
  createApiClient: () => request,
  ApiClientError: class extends Error {},
}));

function peer(reply: unknown = { ok: true }) {
  const callbacks = new Map<string, (payload?: unknown) => unknown>();
  return {
    on: (name: string, callback: (payload?: unknown) => unknown) => callbacks.set(name, callback),
    connect: vi.fn(),
    disconnect: vi.fn(),
    fire: (name: string, payload?: unknown) => callbacks.get(name)?.(payload),
    timeout: vi.fn().mockReturnValue({ emitWithAck: vi.fn().mockResolvedValue(reply) }),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("[SC-RT-008] uses fresh single-use tickets, rejoins and coalesces validated event IDs", async () => {
  vi.useFakeTimers();
  const first = peer();
  const next = peer();
  createSocket.mockReturnValueOnce(first).mockReturnValueOnce(next);
  request.mockResolvedValueOnce({ ticket: "a".repeat(43) }).mockResolvedValueOnce({ ticket: "b".repeat(43) });
  const catchUp = vi.fn();
  const stop = watchProjectRuns({
    endpoint: "https://api.testpulse.test",
    projectId,
    catchUp,
    accessChanged: vi.fn(),
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(createSocket.mock.calls[0]?.[1]).toMatchObject({ auth: { ticket: "a".repeat(43) } });
  await first.fire("connect");
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledTimes(1);

  const event = {
    eventId: "01KBE2E4C0DB8VTTDRQPTTYZ1K",
    version: 1,
    type: "run:started",
    occurredAt: now,
    orgId,
    projectId,
    payload: { runId: projectId, runNumber: 1, branch: "main", commitSha: "1234567", startedAt: now },
  };
  first.fire("run:started", event);
  first.fire("run:started", event);
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledTimes(2);

  first.fire("disconnect", "io server disconnect");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(createSocket.mock.calls[1]?.[1]).toMatchObject({ auth: { ticket: "b".repeat(43) } });
  await next.fire("connect");
  await vi.advanceTimersByTimeAsync(200);
  expect(next.timeout).toHaveBeenCalledTimes(1);
  expect(catchUp).toHaveBeenCalledTimes(3);
  next.fire("run:started", event);
  next.fire("run:started", { ...event, eventId: "01KBE2E4C0DB8VTTDRQPTTYZ2K", projectId: orgId });
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledTimes(3);
  stop();
  expect(next.disconnect).toHaveBeenCalledOnce();
});

it("cancels an in-flight ticket request and never opens a late socket", async () => {
  let release: (value: { ticket: string }) => void = () => undefined;
  request.mockReturnValue(new Promise((resolve) => (release = resolve)));
  const stop = watchProjectRuns({
    endpoint: "https://api.testpulse.test",
    projectId,
    catchUp: vi.fn(),
    accessChanged: vi.fn(),
  });
  const signal = request.mock.calls[0]?.[0].signal;
  stop();
  expect(signal?.aborted).toBe(true);
  release({ ticket: "a".repeat(43) });
  await Promise.resolve();
  expect(createSocket).not.toHaveBeenCalled();
});

it("clears project access on matching revocation and stops retrying a denied rejoin", async () => {
  vi.useFakeTimers();
  const first = peer();
  const next = peer({ ok: false, code: "NOT_FOUND" });
  createSocket.mockReturnValueOnce(first).mockReturnValueOnce(next);
  request.mockResolvedValueOnce({ ticket: "a".repeat(43) }).mockResolvedValueOnce({ ticket: "b".repeat(43) });
  const accessChanged = vi.fn();
  const catchUp = vi.fn();
  const stop = watchProjectRuns({ endpoint: "https://api.testpulse.test", projectId, catchUp, accessChanged });

  await vi.advanceTimersByTimeAsync(0);
  await first.fire("connect");
  first.fire("access:revoked", { projectId: orgId });
  expect(accessChanged).not.toHaveBeenCalled();
  first.fire("access:revoked", { projectId });
  expect(accessChanged).toHaveBeenCalledOnce();

  await vi.advanceTimersByTimeAsync(2_000);
  await next.fire("connect");
  expect(accessChanged).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(40_000);
  expect(catchUp).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
  stop();
});

it("ignores other runs in the same project when watching one run", async () => {
  vi.useFakeTimers();
  const socket = peer();
  createSocket.mockReturnValueOnce(socket);
  request.mockResolvedValueOnce({ ticket: "a".repeat(43) });
  const runId = "01950000-0000-7000-8000-000000000112";
  const catchUp = vi.fn();
  const stop = watchProjectRuns({
    endpoint: "https://api.testpulse.test",
    projectId,
    runId,
    catchUp,
    accessChanged: vi.fn(),
  });
  await vi.advanceTimersByTimeAsync(0);
  await socket.fire("connect");
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledOnce();
  const event = {
    eventId: "01KBE2E4C0DB8VTTDRQPTTYZ1K",
    version: 1,
    type: "run:started",
    occurredAt: now,
    orgId,
    projectId,
    payload: { runId: projectId, runNumber: 1, branch: "main", commitSha: "1234567", startedAt: now },
  };
  socket.fire("run:started", event);
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledOnce();
  socket.fire("run:started", { ...event, payload: { ...event.payload, runId } });
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledTimes(2);
  stop();
});

it("[SC-RT-009] polls after 15 seconds, every 5 seconds, and stops on join or cleanup", async () => {
  vi.useFakeTimers();
  const first = peer();
  const next = peer();
  createSocket.mockReturnValueOnce(first).mockReturnValueOnce(next);
  request.mockResolvedValueOnce({ ticket: "a".repeat(43) }).mockResolvedValueOnce({ ticket: "b".repeat(43) });
  const catchUp = vi.fn();
  const degradedChanged = vi.fn();
  const stop = watchProjectRuns({
    endpoint: "https://api.testpulse.test",
    projectId,
    catchUp,
    accessChanged: vi.fn(),
    degradedChanged,
  });

  await vi.advanceTimersByTimeAsync(14_999);
  expect(degradedChanged).not.toHaveBeenCalled();
  expect(catchUp).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(degradedChanged.mock.calls).toEqual([[true]]);
  expect(catchUp).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(4_999);
  expect(catchUp).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(catchUp).toHaveBeenCalledTimes(2);

  await first.fire("connect");
  await vi.advanceTimersByTimeAsync(150);
  expect(degradedChanged.mock.calls).toEqual([[true], [false]]);
  expect(catchUp).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(catchUp).toHaveBeenCalledTimes(3);

  first.fire("disconnect");
  await vi.advanceTimersByTimeAsync(14_999);
  expect(catchUp).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(1);
  expect(catchUp).toHaveBeenCalledTimes(4);
  stop();
  await vi.advanceTimersByTimeAsync(45_000);
  expect(catchUp).toHaveBeenCalledTimes(4);
  expect(next.disconnect).toHaveBeenCalledOnce();
});

it("[SC-RT-009] clears polling on a denied join and leaves reauthorization to REST", async () => {
  vi.useFakeTimers();
  const socket = peer({ ok: false, code: "NOT_FOUND" });
  createSocket.mockReturnValueOnce(socket);
  request.mockResolvedValueOnce({ ticket: "a".repeat(43) });
  const catchUp = vi.fn();
  const accessChanged = vi.fn();
  const degradedChanged = vi.fn();
  const stop = watchProjectRuns({
    endpoint: "https://api.testpulse.test",
    projectId,
    catchUp,
    accessChanged,
    degradedChanged,
  });
  await vi.advanceTimersByTimeAsync(15_000);
  expect(catchUp).toHaveBeenCalledOnce();
  await socket.fire("connect");
  expect(degradedChanged.mock.calls).toEqual([[true], [false]]);
  expect(accessChanged).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(catchUp).toHaveBeenCalledOnce();
  stop();
});

it("[SC-FLK-009] only refreshes from a validated, unseen flaky transition for the current project and case", async () => {
  vi.useFakeTimers();
  const first = peer();
  const next = peer();
  createSocket.mockReturnValueOnce(first).mockReturnValueOnce(next);
  request.mockResolvedValue({ ticket: "a".repeat(43) });
  const catchUp = vi.fn();
  const testCaseId = "01950000-0000-7000-8000-000000000301";
  const event = {
    eventId: "01KBE2E4C0DB8VTTDRQPTTYZ1K",
    version: 1,
    type: "testcase:flaky-changed",
    occurredAt: now,
    orgId,
    projectId,
    payload: { testCaseId, flakyState: "FLAKY", flakyScore: 80 },
  };
  const stop = watchProject({
    endpoint: "https://api.testpulse.test",
    projectId,
    catchUp,
    accessChanged: vi.fn(),
    flaky: { orgId, testCaseId },
  });
  await vi.advanceTimersByTimeAsync(0);
  first.fire(event.type, event); // Before join.
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).not.toHaveBeenCalled();

  await first.fire("connect");
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledOnce();
  first.fire(event.type, { ...event, orgId: projectId });
  first.fire(event.type, { ...event, projectId: orgId });
  first.fire(event.type, { ...event, version: 2 });
  first.fire(event.type, { ...event, payload: { ...event.payload, testCaseId: projectId } });
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledOnce();

  first.fire(event.type, event);
  first.fire(event.type, event);
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledTimes(2);

  first.fire("disconnect");
  await vi.advanceTimersByTimeAsync(2_000);
  await next.fire("connect");
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledTimes(3);
  next.fire(event.type, event);
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledTimes(3);
  stop();
});

it("[SC-QUA-050] refreshes only for a valid unseen quarantine hint in the joined case", async () => {
  vi.useFakeTimers();
  const first = peer();
  const second = peer();
  createSocket.mockReturnValueOnce(first).mockReturnValueOnce(second);
  request.mockResolvedValue({ ticket: "a".repeat(43) });
  const catchUp = vi.fn();
  const accessChanged = vi.fn();
  const testCaseId = "01950000-0000-7000-8000-000000000301";
  const event = {
    eventId: "01KBE2E4C0DB8VTTDRQPTTYZ1K",
    type: "quarantine:changed",
    version: 1,
    occurredAt: now,
    orgId,
    projectId,
    payload: { testCaseId, quarantineId: "01950000-0000-7000-8000-000000000302", status: "RESOLVED" },
  };
  const stop = watchProject({
    endpoint: "https://api.testpulse.test",
    projectId,
    catchUp,
    accessChanged,
    flaky: { orgId, testCaseId },
  });
  await vi.advanceTimersByTimeAsync(0);
  first.fire(event.type, event);
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).not.toHaveBeenCalled();
  await first.fire("connect");
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledOnce();

  first.fire(event.type, { ...event, orgId: projectId });
  first.fire(event.type, { ...event, projectId: orgId });
  first.fire(event.type, { ...event, payload: { ...event.payload, testCaseId: orgId } });
  first.fire(event.type, { ...event, payload: { ...event.payload, closingNote: "Unexpected private detail" } });
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledOnce();

  first.fire(event.type, event);
  first.fire(event.type, event);
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledTimes(2);
  first.fire("disconnect");
  await vi.advanceTimersByTimeAsync(2000);
  await second.fire("connect");
  await vi.advanceTimersByTimeAsync(200);
  second.fire(event.type, event);
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledTimes(3);
  second.fire("access:revoked", { projectId });
  second.fire(event.type, { ...event, eventId: "01KBE2E4C0DB8VTTDRQPTTYZ1M" });
  await vi.advanceTimersByTimeAsync(200);
  expect(accessChanged).toHaveBeenCalledOnce();
  expect(catchUp).toHaveBeenCalledTimes(3);
  stop();
});

it("[SC-RT-009] reports reconnecting, offline and live to the header, and nothing once stopped", async () => {
  vi.useFakeTimers();
  const socket = peer();
  createSocket.mockReturnValueOnce(socket);
  request.mockResolvedValueOnce({ ticket: "c".repeat(43) });
  const stop = watchProjectRuns({
    endpoint: "https://api.testpulse.test",
    projectId,
    catchUp: vi.fn(),
    accessChanged: vi.fn(),
  });
  expect(realtimeStatus()).toBe("reconnecting");
  await vi.advanceTimersByTimeAsync(15_000);
  expect(realtimeStatus()).toBe("offline");
  await socket.fire("connect");
  await vi.advanceTimersByTimeAsync(0);
  expect(realtimeStatus()).toBe("live");
  socket.fire("disconnect");
  expect(realtimeStatus()).toBe("reconnecting");
  stop();
  expect(realtimeStatus()).toBeNull();

  const unconfigured = watchProjectRuns({ endpoint: "", projectId, catchUp: vi.fn(), accessChanged: vi.fn() });
  expect(realtimeStatus()).toBeNull();
  unconfigured();
});

it("[SC-ANN-024] refreshes only for a valid unseen annotation hint in the joined case", async () => {
  vi.useFakeTimers();
  const first = peer();
  const second = peer();
  createSocket.mockReturnValueOnce(first).mockReturnValueOnce(second);
  request.mockResolvedValue({ ticket: "a".repeat(43) });
  const catchUp = vi.fn();
  const accessChanged = vi.fn();
  const testCaseId = "01950000-0000-7000-8000-000000000301";
  const event = {
    eventId: "01KBE2E4C0DB8VTTDRQPTTYZ1K",
    type: "annotation:created",
    version: 1,
    occurredAt: now,
    orgId,
    projectId,
    payload: {
      testCaseId,
      annotationId: "01950000-0000-7000-8000-000000000302",
      authorId: "01950000-0000-7000-8000-000000000303",
    },
  };
  const stop = watchProject({
    endpoint: "https://api.testpulse.test",
    projectId,
    catchUp,
    accessChanged,
    flaky: { orgId, testCaseId },
  });
  await vi.advanceTimersByTimeAsync(0);
  first.fire(event.type, event);
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).not.toHaveBeenCalled();
  await first.fire("connect");
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledOnce();
  first.fire(event.type, { ...event, orgId: projectId });
  first.fire(event.type, { ...event, projectId: orgId });
  first.fire(event.type, { ...event, payload: { ...event.payload, testCaseId: orgId } });
  first.fire(event.type, { ...event, payload: { ...event.payload, body: "Unexpected private text" } });
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledOnce();
  first.fire(event.type, event);
  first.fire(event.type, event);
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledTimes(2);
  first.fire("disconnect");
  await vi.advanceTimersByTimeAsync(2000);
  await second.fire("connect");
  await vi.advanceTimersByTimeAsync(200);
  second.fire(event.type, event);
  await vi.advanceTimersByTimeAsync(200);
  expect(catchUp).toHaveBeenCalledTimes(3);
  second.fire("access:revoked", { projectId });
  second.fire(event.type, { ...event, eventId: "01KBE2E4C0DB8VTTDRQPTTYZ1M" });
  await vi.advanceTimersByTimeAsync(200);
  expect(accessChanged).toHaveBeenCalledOnce();
  expect(catchUp).toHaveBeenCalledTimes(3);
  stop();
});
