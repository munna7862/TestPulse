import { EventEmitter } from "node:events";
import type { AddressInfo } from "node:net";
import { io, type Socket } from "socket.io-client";
import { expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import type { Redis } from "../../src/lib/redis";
import { registerRedisRealtimeGateway } from "../../src/realtime/redis-gateway";

const origin = "https://dashboard.testpulse.test";

class FakeRedis extends EventEmitter {
  status = "wait";
  connect = vi.fn(() => Promise.resolve());
  disconnect = vi.fn();
  subscribe = vi.fn(() => Promise.resolve(1));
  psubscribe = vi.fn(() => Promise.resolve(1));
  unsubscribe = vi.fn(() => Promise.resolve(0));
  punsubscribe = vi.fn(() => Promise.resolve(0));

  transition(status: "ready" | "close") {
    this.status = status;
    this.emit(status);
  }
}

it("keeps HTTP up and rejects realtime upgrades until Redis subscriptions succeed", async () => {
  const env = loadApiEnv({ NODE_ENV: "test", WEB_ORIGIN: origin });
  const app = await buildApp({ env, logger: false });
  const pub = new FakeRedis();
  const sub = new FakeRedis();
  const tickets = { redeem: vi.fn(() => Promise.resolve("user")) };
  const sockets: Socket[] = [];
  let url: string;
  const connect = () =>
    new Promise<Socket>((resolve, reject) => {
      const socket = io(url, {
        autoConnect: false,
        transports: ["websocket"],
        forceNew: true,
        reconnection: false,
        extraHeaders: { Origin: origin },
        auth: { ticket: "a".repeat(43) },
      });
      sockets.push(socket);
      socket.once("connect", () => resolve(socket));
      socket.once("connect_error", reject);
      socket.connect();
    });

  try {
    registerRedisRealtimeGateway(app, {
      webOrigin: origin,
      tickets,
      publisher: pub as unknown as Redis,
      subscriber: sub as unknown as Redis,
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    expect((await fetch(`${url}/health`)).status).toBe(200);
    expect(sub.subscribe).not.toHaveBeenCalled();
    await expect(connect()).rejects.toThrow();

    sub.psubscribe.mockRejectedValueOnce(new Error("subscription unavailable"));
    pub.transition("ready");
    sub.transition("ready");
    await expect(connect()).rejects.toThrow();
    expect(tickets.redeem).not.toHaveBeenCalled();

    sub.transition("close");
    sub.transition("ready");
    expect((await connect()).connected).toBe(true);
    expect(sub.subscribe).toHaveBeenCalledTimes(2);
    expect(tickets.redeem).toHaveBeenCalledTimes(1);

    sub.transition("close");
    await expect.poll(() => sockets.find((socket) => socket.connected)).toBeUndefined();
    await expect(connect()).rejects.toThrow();
    expect((await fetch(`${url}/health`)).status).toBe(200);
  } finally {
    for (const socket of sockets) socket.disconnect();
    await app.close();
  }
});
