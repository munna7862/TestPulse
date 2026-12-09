import type { AddressInfo } from "node:net";
import { io } from "socket.io-client";
import { expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { registerRealtimeGateway } from "../../src/realtime/gateway";

const origin = "https://dashboard.testpulse.test";
const projectId = "4adbb55e-6514-430e-a862-26c0721889dd";
const orgId = "8740563a-03f5-4dba-9580-ff410161bcf6";

it("[SC-RT-003] [SC-RT-004] [SC-RT-006] joins the authorized version and evicts after access changes", async () => {
  const app = await buildApp({ env: loadApiEnv({ NODE_ENV: "test", WEB_ORIGIN: origin }), logger: false });
  const allowed = { orgId, projectId, role: "MEMBER" as const, realtimeAccessVersion: 3 };
  const projectAccess = vi.fn((_userId: string, id: string) => {
    // Promise-based because production looks up current membership in PostgreSQL.
    return Promise.resolve(id === projectId ? allowed : null);
  });
  const gateway = registerRealtimeGateway(app, {
    webOrigin: origin,
    tickets: { redeem: () => Promise.resolve("user") },
    projectAccess,
    projectRecheckMs: 60,
  });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const socket = io(`http://127.0.0.1:${(app.server.address() as AddressInfo).port}`, {
    autoConnect: false,
    transports: ["websocket"],
    extraHeaders: { Origin: origin },
    auth: { ticket: "a".repeat(43) },
  });
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", () => resolve());
      socket.once("connect_error", reject);
      socket.connect();
    });
    const emit = (name: "join:project" | "leave:project", id: string) =>
      socket.timeout(1_000).emitWithAck(name, { projectId: id }) as Promise<{ ok: boolean; code?: string }>;

    await expect(emit("join:project", "malformed")).resolves.toEqual({ ok: false, code: "NOT_FOUND" });
    await expect(emit("join:project", orgId)).resolves.toEqual({ ok: false, code: "NOT_FOUND" });
    await expect(emit("join:project", projectId)).resolves.toEqual({ ok: true });
    expect(gateway.sockets.adapter.rooms.get(`project:${projectId}:v3`)).toEqual(new Set([socket.id]));
    const received = new Promise<unknown>((resolve) => socket.once("run:started", resolve));
    const started = {
      eventId: "01KBE2E4C0DB8VTTDRQPTTYZ1K",
      type: "run:started" as const,
      version: 1 as const,
      occurredAt: "2026-12-09T12:00:00.000Z",
      orgId,
      projectId,
      payload: {
        runId: projectId,
        runNumber: 1,
        branch: "main",
        commitSha: "1234567",
        startedAt: "2026-12-09T12:00:00.000Z",
      },
    };
    gateway.to(`project:${projectId}:v3`).emit("run:started", started);
    await expect(received).resolves.toEqual(started);
    await expect(emit("leave:project", projectId)).resolves.toEqual({ ok: true });
    expect(gateway.sockets.adapter.rooms.has(`project:${projectId}:v3`)).toBe(false);

    let release: ((access: typeof allowed) => void) | undefined;
    const inFlight = new Promise<typeof allowed>((resolve) => {
      release = resolve;
    });
    projectAccess.mockImplementationOnce(() => inFlight);
    const before = projectAccess.mock.calls.length;
    const pending = emit("join:project", projectId);
    await expect.poll(() => projectAccess.mock.calls.length).toBeGreaterThan(before);
    await expect(emit("leave:project", projectId)).resolves.toEqual({ ok: true });
    release?.(allowed);
    await expect(pending).resolves.toEqual({ ok: false, code: "NOT_FOUND" });
    expect(gateway.sockets.adapter.rooms.has(`project:${projectId}:v3`)).toBe(false);

    await expect(emit("join:project", projectId)).resolves.toEqual({ ok: true });

    const revoked = new Promise<unknown>((resolve) => socket.once("access:revoked", resolve));
    projectAccess.mockResolvedValue(null);
    await expect(revoked).resolves.toEqual({ projectId });
    expect(gateway.sockets.adapter.rooms.has(`project:${projectId}:v3`)).toBe(false);
  } finally {
    socket.disconnect();
    await app.close();
  }
});
