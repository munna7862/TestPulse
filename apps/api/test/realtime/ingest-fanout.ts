import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { availableParallelism, totalmem } from "node:os";
import { useTestDatabase } from "@testpulse/db/testing";
import type { RunRealtimeEvent } from "@testpulse/shared";
import { expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { createRedis } from "../../src/lib/redis";
import { generateApiKeySecret } from "../../src/modules/api-keys/api-keys.service";
import { createProjectRoomAccess, resolveProjectRoomVersion } from "../../src/plugins/tenant-context";
import { createVersionedRealtimePublisher } from "../../src/realtime/publisher";
import { createRealtimeAdapterClient, registerRedisRealtimeGateway } from "../../src/realtime/redis-gateway";
import { RealtimeTicketStore } from "../../src/realtime/ticket-store";

const database = useTestDatabase();
const origin = "https://dashboard.testpulse.test";
const clients = 1000,
  batches = 10,
  size = 20;
const now = () => performance.timeOrigin + performance.now();
const p95 = (values: number[]) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1] ?? Infinity;
const report = z.object({
  distinct: z.number(),
  disconnects: z.number(),
  unexpected: z.number(),
  duplicates: z.number(),
  invalid: z.number(),
  missing: z.number(),
  control: z.number(),
  times: z.array(z.array(z.number())),
});

async function exchange(child: ChildProcess, message: Record<string, unknown>) {
  return new Promise<unknown>((resolve, reject) => {
    const fail = () => {
      cleanup();
      reject(new Error("Client process failed or timed out"));
    };
    const receive = (data: unknown) => {
      cleanup();
      resolve(data);
    };
    const timer = setTimeout(fail, 20000);
    function cleanup() {
      clearTimeout(timer);
      child.off("message", receive);
      child.off("exit", fail);
      child.off("error", fail);
    }
    child.once("message", receive).once("exit", fail).once("error", fail);
    child.send(message, (err) => {
      if (err) fail();
    });
  });
}

it("[SC-PERF-002] delivers authenticated HTTP batches through Redis to each of 1000 authorized sockets", async () => {
  const db = database.db;
  const url = process.env.FANOUT_REDIS_URL ?? "";
  const eventRedis = createRedis(url),
    ticketRedis = createRedis(url);
  const tickets = new RealtimeTicketStore(ticketRedis);
  const publisher = createVersionedRealtimePublisher(eventRedis.publish.bind(eventRedis), (orgId, projectId) =>
    resolveProjectRoomVersion(db, orgId, projectId),
  );
  const published: { event: RunRealtimeEvent; at: number }[] = [];
  const app = await buildApp({
    env: loadApiEnv({ NODE_ENV: "test", WEB_ORIGIN: origin }),
    logger: false,
    db,
    realtimePublisher: {
      async emit(input) {
        const at = now();
        const event = await publisher.emit(input);
        if (event.type === "run:progress") published.push({ event, at });
        return event;
      },
    },
  });
  const child = fork(fileURLToPath(new URL("./fanout-clients.ts", import.meta.url)), [], { execArgv: [], env: {} });
  const deadline = setTimeout(() => child.kill(), 150000);
  try {
    registerRedisRealtimeGateway(app, {
      webOrigin: origin,
      tickets,
      publisher: createRealtimeAdapterClient(url),
      subscriber: createRealtimeAdapterClient(url),
      projectAccess: createProjectRoomAccess(db),
    });
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    async function tenant() {
      const org = await db.organization.create({ data: { name: "Fanout", slug: crypto.randomUUID() } });
      const user = await db.user.create({ data: { name: "Viewer", email: crypto.randomUUID() + "@example.test" } });
      await db.orgMember.create({ data: { orgId: org.id, userId: user.id, role: "VIEWER" } });
      const project = await db.project.create({ data: { orgId: org.id, name: "Test", slug: "test" } });
      const { plaintextKey, ...hashed } = generateApiKeySecret();
      await db.apiKey.create({
        data: { ...hashed, orgId: org.id, projectId: project.id, createdById: user.id, name: "CI" },
      });
      async function post(path: string, body: unknown, status: number) {
        const response = await fetch(address + "/api/v1/ingest/runs" + path, {
          method: "POST",
          headers: { authorization: "Bearer " + plaintextKey, "content-type": "application/json" },
          body: JSON.stringify(body),
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        });
        expect(response.status).toBe(status);
        return await response.json();
      }
      const result = await post(
        "",
        {
          externalRunId: "fanout",
          branch: "main",
          commitSha: "abcdef0",
          ciProvider: "local",
          shardIndex: 1,
          shardTotal: 1,
          runner: { name: "playwright" },
          reporterVersion: "1",
          startedAt: new Date().toISOString(),
        },
        201,
      );
      const {
        data: { runId },
      } = z.object({ data: z.object({ runId: z.uuid() }) }).parse(result);
      return {
        projectId: project.id,
        userId: user.id,
        runId,
        send: (body: unknown) => post("/" + runId + "/results", body, 200),
      };
    }
    const target = await tenant(),
      control = await tenant();
    for (const group of [control, target]) {
      for (let i = 0; i < (group === control ? 1 : clients); i += 50) {
        const issued = await Promise.all(
          Array.from({ length: group === control ? 1 : 50 }, async () => (await tickets.issue(group.userId)).ticket),
        );
        expect(
          await exchange(child, {
            address,
            origin,
            projectId: group.projectId,
            tickets: issued,
            deny: group === control ? target.projectId : control.projectId,
          }),
        ).toBe("joined");
      }
    }
    const body = (i: number) => ({
      batchId: crypto.randomUUID(),
      shardIndex: 1,
      results: Array.from({ length: size }, (_, n) => ({
        filePath: "tests/fanout.spec.ts",
        titlePath: ["case-" + i + "-" + n],
        status: "passed",
        retryCount: 0,
        durationMs: 20,
      })),
    });
    const http: number[] = [],
      starts: number[] = [];
    for (let i = 0; i < batches; i++) {
      const batch = body(i);
      const start = now();
      starts.push(start);
      const reply = await target.send(batch);
      http.push(now() - start);
      expect(reply).toMatchObject({ data: { accepted: size, counters: { total: (i + 1) * size } } });
      if (i === 0) expect(await target.send(batch)).toEqual(reply);
      expect(published).toHaveLength(i + 1);
      expect(published[i]?.event).toMatchObject({
        projectId: target.projectId,
        payload: {
          runId: target.runId,
          counters: { total: (i + 1) * size },
          results: batch.results.map((r) => ({ title: r.titlePath[0], status: "PASSED" })),
        },
      });
    }
    await control.send(body(batches));
    expect(published).toHaveLength(batches + 1);
    expect(new Set(published.map((p) => p.event.eventId)).size).toBe(batches + 1);
    expect(published.at(-1)?.event).toMatchObject({ projectId: control.projectId, payload: { runId: control.runId } });
    expect(await db.testResult.count({ where: { runId: target.runId } })).toBe(batches * size);

    const stats = report.parse(await exchange(child, { events: published.map((p) => p.event) }));
    const { times, ...counts } = stats;
    console.info("[SC-PERF-002] " + JSON.stringify(counts));
    expect(counts).toEqual({
      distinct: clients + 1,
      disconnects: 0,
      unexpected: 0,
      duplicates: 0,
      invalid: 0,
      missing: 0,
      control: 1,
    });
    expect(times).toHaveLength(batches);
    const deliveries = times.map((arrivals, i) => {
      expect(arrivals).toHaveLength(clients);
      return arrivals.map((t) => t - (published[i]?.at ?? Infinity));
    });
    const all = deliveries.flat();
    const e2e = times.flatMap((arrivals, i) => arrivals.map((t) => t - (starts[i] ?? Infinity)));
    console.info(
      "[SC-PERF-002] " +
        JSON.stringify({
          httpMs: http,
          httpP95: p95(http),
          parallel: availableParallelism(),
          ram: totalmem(),
          publishP95: p95(all),
          worstBatchP95: Math.max(...deliveries.map(p95)),
          requestToArrivalP95: p95(e2e),
          deliveries: all.length,
        }),
    );
    expect(Math.min(...all)).toBeGreaterThanOrEqual(0);
    expect(p95(all)).toBeLessThan(200);
  } finally {
    clearTimeout(deadline);
    child.kill();
    try {
      await app.close();
    } finally {
      eventRedis.disconnect();
      ticketRedis.disconnect();
    }
  }
});
