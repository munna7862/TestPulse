import type { PrismaClient } from "@testpulse/db";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";

const env = loadApiEnv({ NODE_ENV: "test", WEB_ORIGIN: "https://dashboard.testpulse.test" });
const now = Date.now();
const ticket = "a".repeat(43);
const session = {
  id: "session",
  revokedAt: null,
  expiresAt: new Date(now + 60_000),
  user: { id: "user", deletedAt: null },
};
const issue = vi.fn();
const findUnique = vi.fn();
let app: FastifyInstance;
let access: string;

beforeEach(async () => {
  findUnique.mockReset().mockResolvedValue(session);
  issue.mockReset().mockResolvedValue({ ticket, expiresAt: new Date(now + 60_000).toISOString() });
  const db = { session: { findUnique } } as unknown as PrismaClient;
  app = await buildApp({ env, db, logger: false, realtimeTickets: { issue } });
  access = app.jwt.sign({ sub: "user", sid: "session" }, { expiresIn: "15m" });
});

afterEach(async () => {
  await app.close();
});

async function request(headers: Record<string, string>) {
  return app.inject({ method: "POST", url: "/api/v1/realtime/ticket", headers });
}

describe("realtime ticket endpoint", () => {
  it("[SC-RT-011] issues a non-cacheable ticket for the cookie user, not the bearer", async () => {
    const other = app.jwt.sign({ sub: "different-user", sid: "different-session" });
    const response = await request({
      cookie: `tp_access=${access}`,
      authorization: `Bearer ${other}`,
      origin: env.WEB_ORIGIN,
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.json()).toEqual({ ticket, expiresAt: new Date(now + 60_000).toISOString() });
    expect(findUnique).toHaveBeenCalledWith({ where: { id: "session" }, include: { user: true } });
    expect(issue).toHaveBeenCalledExactlyOnceWith("user");
  });

  it("[SC-RT-011] rejects missing, bearer-only, invalid, and revoked cookie sessions", async () => {
    const origin = env.WEB_ORIGIN;
    expect((await request({ origin })).statusCode).toBe(401);
    expect((await request({ origin, authorization: `Bearer ${access}` })).statusCode).toBe(401);
    expect((await request({ origin, cookie: "tp_access=invalid" })).statusCode).toBe(401);
    findUnique.mockResolvedValueOnce({ ...session, revokedAt: new Date() });
    expect((await request({ origin, cookie: `tp_access=${access}` })).statusCode).toBe(401);
    expect(issue).not.toHaveBeenCalled();
  });

  it("[SC-RT-011] refuses missing and cross-site origins before issuing a ticket", async () => {
    const cookie = `tp_access=${access}`;
    expect((await request({ cookie })).statusCode).toBe(403);
    expect((await request({ cookie, origin: "https://other.test" })).statusCode).toBe(403);
    expect(issue).not.toHaveBeenCalled();
  });

  it("[SC-RT-011] fails closed without revealing storage errors", async () => {
    issue.mockRejectedValueOnce(new Error("private storage detail"));
    const response = await request({ origin: env.WEB_ORIGIN, cookie: `tp_access=${access}` });
    expect(response.statusCode).toBe(503);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).not.toContain("private storage detail");
    expect(response.body).not.toContain(ticket);
  });
});
