import { useTestDatabase } from "@testpulse/db/testing";
import type { RealtimeClientEvents, RealtimeServerEvents } from "@testpulse/shared";
import { io, type Socket } from "socket.io-client";
import { expect, it } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { createRedis } from "../../src/lib/redis";
import { createProjectRoomAccess, resolveProjectRoomVersion } from "../../src/plugins/tenant-context";
import { createVersionedRealtimePublisher } from "../../src/realtime/publisher";
import { createRealtimeAdapterClient, registerRedisRealtimeGateway } from "../../src/realtime/redis-gateway";
import { RealtimeTicketStore } from "../../src/realtime/ticket-store";

// FR-RT-07 (P05-S06): with 100 dashboards watching one project, run:progress reaches them with p95 under 200 ms,
// measured from just before publish to arrival, through real Redis and one gateway instance.
const testDb = useTestDatabase();
const origin = "https://dashboard.testpulse.test";
const CLIENTS = 100;
const EVENTS = 20;
const RESULTS_PER_EVENT = 50;
const P95_BUDGET_MS = 200;
type Client = Socket<RealtimeServerEvents, RealtimeClientEvents>;

it("[SC-PERF-002] 100 clients receive run:progress with p95 publish-to-receive latency under 200 ms", async () => {
  const db = testDb.db;
  const url = process.env.REDIS_URL ?? "";
  const eventRedis = createRedis(url);
  const ticketRedis = createRedis(url);
  const tickets = new RealtimeTicketStore(ticketRedis);
  const app = await buildApp({ env: loadApiEnv({ NODE_ENV: "test", WEB_ORIGIN: origin }), logger: false });
  const clients: Client[] = [];
  try {
    registerRedisRealtimeGateway(app, {
      webOrigin: origin,
      tickets,
      publisher: createRealtimeAdapterClient(url),
      subscriber: createRealtimeAdapterClient(url),
      projectAccess: createProjectRoomAccess(db),
    });
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const org = await db.organization.create({ data: { name: "Latency", slug: crypto.randomUUID() } });
    const user = await db.user.create({ data: { name: "Watcher", email: `${crypto.randomUUID()}@example.test` } });
    await db.orgMember.create({ data: { orgId: org.id, userId: user.id, role: "VIEWER" } });
    const project = await db.project.create({ data: { name: "Live", slug: "live", orgId: org.id } });

    const arrivals = new Map<string, number[]>();
    await Promise.all(
      Array.from({ length: CLIENTS }, async () => {
        const { ticket } = await tickets.issue(user.id);
        const socket: Client = io(address, {
          autoConnect: false,
          transports: ["websocket"],
          extraHeaders: { Origin: origin },
          auth: { ticket },
          reconnection: false,
          timeout: 5_000,
        });
        clients.push(socket);
        await new Promise<void>((resolve, reject) => {
          socket.once("connect", resolve);
          socket.once("connect_error", reject);
          socket.connect();
        });
        socket.on("run:progress", (event) => {
          const at = performance.now();
          arrivals.set(event.eventId, [...(arrivals.get(event.eventId) ?? []), at]);
        });
        await expect(socket.timeout(5_000).emitWithAck("join:project", { projectId: project.id })).resolves.toEqual({
          ok: true,
        });
      }),
    );

    const publisher = createVersionedRealtimePublisher(eventRedis.publish.bind(eventRedis), (orgId, projectId) =>
      resolveProjectRoomVersion(db, orgId, projectId),
    );
    const runId = crypto.randomUUID();
    const sentAt = new Map<string, number>();
    for (let index = 0; index < EVENTS; index++) {
      const started = performance.now();
      const event = await publisher.emit({
        type: "run:progress",
        orgId: org.id,
        projectId: project.id,
        occurredAt: new Date().toISOString(),
        payload: {
          runId,
          counters: {
            total: (index + 1) * RESULTS_PER_EVENT,
            passed: (index + 1) * RESULTS_PER_EVENT,
            failed: 0,
            skipped: 0,
            flaky: 0,
            quarantinedFailed: 0,
          },
          results: Array.from({ length: RESULTS_PER_EVENT }, (_, n) => ({
            testCaseId: crypto.randomUUID(),
            title: `checkout case ${index * RESULTS_PER_EVENT + n}`,
            status: "PASSED" as const,
            durationMs: 40 + n,
          })),
        },
      });
      sentAt.set(event.eventId, started);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    await expect
      .poll(() => [...sentAt.keys()].every((id) => arrivals.get(id)?.length === CLIENTS), { timeout: 10_000 })
      .toBe(true);
    const latencies = [...sentAt].flatMap(([id, started]) => (arrivals.get(id) ?? []).map((at) => at - started));
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.ceil(latencies.length * 0.95) - 1] ?? Number.POSITIVE_INFINITY;
    console.info(
      `[SC-PERF-002] ${latencies.length} deliveries to ${CLIENTS} clients: p50 ${latencies[Math.floor(latencies.length / 2)]?.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`,
    );
    expect(latencies).toHaveLength(CLIENTS * EVENTS);
    expect(p95).toBeLessThan(P95_BUDGET_MS);
  } finally {
    for (const socket of clients) socket.disconnect();
    await app.close();
    eventRedis.disconnect();
    ticketRedis.disconnect();
  }
});
