import type { AddressInfo } from "node:net";
import { io, type Socket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { registerRealtimeGateway } from "../../src/realtime/gateway";

const origin = "https://dashboard.testpulse.test";
const ticket = "a".repeat(43);
const redeem = vi.fn<(ticket: string) => Promise<string | null>>();
const clients: Socket[] = [];
let app: Awaited<ReturnType<typeof buildApp>>;
let gateway: ReturnType<typeof registerRealtimeGateway>;
let url: string;

function client(auth: Record<string, unknown>, requestOrigin?: string): Socket {
  const socket = io(url, {
    autoConnect: false,
    forceNew: true,
    reconnection: false,
    timeout: 1_000,
    transports: ["websocket"],
    extraHeaders: requestOrigin ? { Origin: requestOrigin } : {},
    auth,
  });
  clients.push(socket);
  return socket;
}

function connect(socket: Socket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
    socket.connect();
  });
}

beforeEach(async () => {
  redeem.mockReset().mockResolvedValueOnce("user-one").mockResolvedValue(null);
  app = await buildApp({ env: loadApiEnv({ NODE_ENV: "test", WEB_ORIGIN: origin }), logger: false });
  gateway = registerRealtimeGateway(app, { webOrigin: origin, tickets: { redeem } });
  await app.listen({ port: 0, host: "127.0.0.1" });
  url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  for (const socket of clients.splice(0)) socket.disconnect();
  await app.close();
});

describe("realtime gateway", () => {
  it("[SC-RT-001] authenticates once and joins the socket's user room", async () => {
    const socket = client({ ticket }, origin);
    await connect(socket);
    expect(socket.connected).toBe(true);
    expect(redeem).toHaveBeenCalledExactlyOnceWith(ticket);
    expect(gateway.sockets.adapter.rooms.get("user:user-one")).toEqual(new Set([socket.id]));
    expect(gateway.sockets.sockets.get(socket.id ?? "")?.rooms).toEqual(new Set([socket.id, "user:user-one"]));
    await expect(connect(client({ ticket }, origin))).rejects.toMatchObject({
      data: { code: "TICKET_INVALID" },
    });
  });

  it("[SC-RT-002] denies sockets with missing or malformed tickets without querying storage", async () => {
    await expect(connect(client({}, origin))).rejects.toMatchObject({ data: { code: "TICKET_INVALID" } });
    await expect(connect(client({ ticket: 42 }, origin))).rejects.toMatchObject({ data: { code: "TICKET_INVALID" } });
    expect(redeem).not.toHaveBeenCalled();
  });

  it("[SC-RT-002] denies unavailable tickets and redacts storage error details", async () => {
    redeem.mockReset().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("private storage detail"));
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(connect(client({ ticket }, origin))).rejects.toMatchObject({
        message: "Invalid realtime ticket",
        data: { code: "TICKET_INVALID" },
      });
    }
  });

  it("[SC-RT-002] rejects disallowed and absent origins before redeeming a ticket", async () => {
    await expect(connect(client({ ticket }, "https://other.test"))).rejects.toThrow();
    await expect(connect(client({ ticket }))).rejects.toThrow();
    expect(redeem).not.toHaveBeenCalled();
  });

  it("[SC-RT-001] disconnects clients when the API closes", async () => {
    const socket = client({ ticket }, origin);
    await connect(socket);
    const disconnected = new Promise<void>((resolve) => {
      socket.once("disconnect", () => resolve());
    });
    await app.close();
    await disconnected;
    expect(socket.connected).toBe(false);
  });
});
