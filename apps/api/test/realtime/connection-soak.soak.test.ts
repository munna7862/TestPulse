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

// FR-RT-07 (P10-S03): one gateway instance holds 1,000 WebSocket connections for 10 minutes while live progress
// keeps flowing. Clients run in the same process, so the CPU and memory figures include them.
const testDb = useTestDatabase();
const origin = "https://dashboard.testpulse.test";
const CLIENTS = Number(process.env.SOAK_CLIENTS ?? 1000);
const MINUTES = Number(process.env.SOAK_MINUTES ?? 10);
const PUBLISH_EVERY_MS = 5_000;
const SAMPLE_EVERY_MS = 30_000;
type Client = Socket<RealtimeServerEvents, RealtimeClientEvents>;

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * fraction) - 1] ?? Number.POSITIVE_INFINITY;
}

it(`[SC-PERF-003] holds ${CLIENTS} connections on one gateway for ${MINUTES} minutes with stable memory and CPU`, async () => {
  const db = testDb.db;
  const url = process.env.REDIS_URL ?? "";
  const eventRedis = createRedis(url);
  const ticketRedis = createRedis(url);
  const tickets = new RealtimeTicketStore(ticketRedis);
  const app = await buildApp({ env: loadApiEnv({ NODE_ENV: "test", WEB_ORIGIN: origin }), logger: false });
  const clients: Client[] = [];
  let disconnects = 0;
  try {
    registerRedisRealtimeGateway(app, {
      webOrigin: origin,
      tickets,
      publisher: createRealtimeAdapterClient(url),
      subscriber: createRealtimeAdapterClient(url),
      projectAccess: createProjectRoomAccess(db),
    });
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const org = await db.organization.create({ data: { name: "Soak", slug: crypto.randomUUID() } });
    const user = await db.user.create({ data: { name: "Watcher", email: `${crypto.randomUUID()}@example.test` } });
    await db.orgMember.create({ data: { orgId: org.id, userId: user.id, role: "VIEWER" } });
    const project = await db.project.create({ data: { name: "Soak", slug: "soak", orgId: org.id } });

    const arrivals = new Map<string, number[]>();
    // Connect in groups of 50, the way dashboards arrive over a few seconds rather than all at once.
    for (let group = 0; group < CLIENTS; group += 50) {
      await Promise.all(
        Array.from({ length: Math.min(50, CLIENTS - group) }, async () => {
          const { ticket } = await tickets.issue(user.id);
          const socket: Client = io(address, {
            autoConnect: false,
            transports: ["websocket"],
            extraHeaders: { Origin: origin },
            auth: { ticket },
            reconnection: false,
            timeout: 10_000,
          });
          clients.push(socket);
          await new Promise<void>((resolve, reject) => {
            socket.once("connect", resolve);
            socket.once("connect_error", reject);
            socket.connect();
          });
          socket.on("disconnect", () => disconnects++);
          socket.on("run:progress", (event) => {
            const at = performance.now();
            arrivals.set(event.eventId, [...(arrivals.get(event.eventId) ?? []), at]);
          });
          await expect(socket.timeout(10_000).emitWithAck("join:project", { projectId: project.id })).resolves.toEqual({
            ok: true,
          });
        }),
      );
    }

    const publisher = createVersionedRealtimePublisher(eventRedis.publish.bind(eventRedis), (orgId, projectId) =>
      resolveProjectRoomVersion(db, orgId, projectId),
    );
    const runId = crypto.randomUUID();
    const sentAt = new Map<string, number>();
    const samples: { atMinute: number; heapMb: number; rssMb: number; cpuPercent: number }[] = [];
    const begin = performance.now();
    let lastCpu = process.cpuUsage();
    let lastSampleAt = begin;
    let lastPublishAt = begin - PUBLISH_EVERY_MS;
    let published = 0;
    while (performance.now() - begin < MINUTES * 60_000) {
      const now = performance.now();
      if (now - lastPublishAt >= PUBLISH_EVERY_MS) {
        lastPublishAt = now;
        published++;
        const event = await publisher.emit({
          type: "run:progress",
          orgId: org.id,
          projectId: project.id,
          occurredAt: new Date().toISOString(),
          payload: {
            runId,
            counters: {
              total: published * 20,
              passed: published * 20,
              failed: 0,
              skipped: 0,
              flaky: 0,
              quarantinedFailed: 0,
            },
            results: Array.from({ length: 20 }, (_, n) => ({
              testCaseId: crypto.randomUUID(),
              title: `soak case ${published * 20 + n}`,
              status: "PASSED" as const,
              durationMs: 30 + n,
            })),
          },
        });
        sentAt.set(event.eventId, now);
      }
      if (now - lastSampleAt >= SAMPLE_EVERY_MS) {
        const cpu = process.cpuUsage(lastCpu);
        const cpuPercent = ((cpu.user + cpu.system) / 1000 / (now - lastSampleAt)) * 100;
        const memory = process.memoryUsage();
        samples.push({
          atMinute: Math.round(((now - begin) / 60_000) * 10) / 10,
          heapMb: Math.round(memory.heapUsed / 1e6),
          rssMb: Math.round(memory.rss / 1e6),
          cpuPercent: Math.round(cpuPercent),
        });
        lastCpu = process.cpuUsage();
        lastSampleAt = now;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    await expect
      .poll(() => [...sentAt.keys()].every((id) => arrivals.get(id)?.length === CLIENTS), { timeout: 30_000 })
      .toBe(true);
    const latencies = [...sentAt].flatMap(([id, started]) => (arrivals.get(id) ?? []).map((at) => at - started));
    const p95 = percentile(latencies, 0.95);
    console.info(
      `[SC-PERF-003] ${CLIENTS} clients, ${published} events, p95 ${p95.toFixed(1)} ms, disconnects ${disconnects}`,
    );
    console.info(`[SC-PERF-003] samples ${JSON.stringify(samples)}`);

    // No disconnect storm: every connection stayed up and received every event.
    expect(disconnects).toBe(0);
    expect(latencies).toHaveLength(CLIENTS * published);
    expect(p95).toBeLessThan(200);
    // Stable: memory and CPU in the second half stay within reach of the first half (no steady climb).
    const half = Math.floor(samples.length / 2);
    const early = samples.slice(1, Math.max(2, half));
    const late = samples.slice(half);
    const peak = (list: typeof samples, key: "heapMb" | "rssMb" | "cpuPercent") => Math.max(...list.map((s) => s[key]));
    const average = (list: typeof samples, key: "cpuPercent") => list.reduce((sum, s) => sum + s[key], 0) / list.length;
    expect(peak(late, "heapMb")).toBeLessThan(peak(early, "heapMb") * 1.5 + 20);
    expect(peak(late, "rssMb")).toBeLessThan(peak(early, "rssMb") * 1.5 + 50);
    expect(average(late, "cpuPercent")).toBeLessThan(average(early, "cpuPercent") * 2 + 10);
  } finally {
    for (const socket of clients) socket.disconnect();
    await app.close();
    eventRedis.disconnect();
    ticketRedis.disconnect();
  }
});
