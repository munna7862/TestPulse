import { useTestDatabase } from "@testpulse/db/testing";
import type { RealtimeClientEvents, RealtimeServerEvents, RunRealtimeEvent } from "@testpulse/shared";
import { io, type Socket } from "socket.io-client";
import { expect, it } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { createRedis } from "../../src/lib/redis";
import { OrgService } from "../../src/modules/orgs/orgs.service";
import { createProjectRoomAccess, resolveProjectRoomVersion } from "../../src/plugins/tenant-context";
import { createVersionedRealtimePublisher } from "../../src/realtime/publisher";
import { createRealtimeAdapterClient, registerRedisRealtimeGateway } from "../../src/realtime/redis-gateway";
import { RealtimeTicketStore } from "../../src/realtime/ticket-store";

const testDb = useTestDatabase();
const origin = "https://dashboard.testpulse.test";
type Client = Socket<RealtimeServerEvents, RealtimeClientEvents>;
type Started = Extract<RunRealtimeEvent, { type: "run:started" }>;

it("[SC-RT-005] [SC-RT-006] delivers once across gateways and stops delivery to a revoked member", async () => {
  const db = testDb.db;
  const url = process.env.REDIS_URL ?? "";
  const eventRedis = createRedis(url);
  const ticketRedisA = createRedis(url);
  const ticketRedisB = createRedis(url);
  const tickets = [new RealtimeTicketStore(ticketRedisA), new RealtimeTicketStore(ticketRedisB)] as const;
  const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
  const clients = new Set<Client>();

  const startGateway = async (store: RealtimeTicketStore) => {
    const app = await buildApp({ env: loadApiEnv({ NODE_ENV: "test", WEB_ORIGIN: origin }), logger: false });
    apps.push(app);
    registerRedisRealtimeGateway(app, {
      webOrigin: origin,
      tickets: store,
      publisher: createRealtimeAdapterClient(url),
      subscriber: createRealtimeAdapterClient(url),
      projectAccess: createProjectRoomAccess(db),
    });
    return await app.listen({ host: "127.0.0.1", port: 0 });
  };

  const connect = async (address: string, store: RealtimeTicketStore, userId: string) => {
    const { ticket } = await store.issue(userId);
    const socket: Client = io(address, {
      autoConnect: false,
      transports: ["websocket"],
      extraHeaders: { Origin: origin },
      auth: { ticket },
      reconnection: false,
      timeout: 1_500,
    });
    clients.add(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
      socket.connect();
    });
    const events: Started[] = [];
    socket.on("run:started", (event) => events.push(event));
    return { socket, events };
  };

  const join = (socket: Client, projectId: string) => socket.timeout(2_000).emitWithAck("join:project", { projectId });
  const publisher = createVersionedRealtimePublisher(eventRedis.publish.bind(eventRedis), (orgId, projectId) =>
    resolveProjectRoomVersion(db, orgId, projectId),
  );
  const publish = ({ orgId, id }: { orgId: string; id: string }, runNumber: number) => {
    const occurredAt = new Date().toISOString();
    return publisher.emit({
      type: "run:started",
      orgId,
      projectId: id,
      occurredAt,
      payload: { runId: crypto.randomUUID(), runNumber, branch: "main", commitSha: "1234567", startedAt: occurredAt },
    });
  };
  const waitFor = (events: readonly Started[], id: string) =>
    expect.poll(() => events.some(({ eventId }) => eventId === id), { timeout: 3_000 }).toBe(true);

  try {
    const [org, otherOrg, owner, viewer] = await Promise.all([
      db.organization.create({ data: { name: "Main org", slug: crypto.randomUUID() } }),
      db.organization.create({ data: { name: "Other org", slug: crypto.randomUUID() } }),
      db.user.create({ data: { name: "Owner", email: `${crypto.randomUUID()}@example.test` } }),
      db.user.create({ data: { name: "Viewer", email: `${crypto.randomUUID()}@example.test` } }),
    ]);
    const [project, barrier] = await Promise.all([
      db.project.create({ data: { name: "Watched", slug: "watched", orgId: org.id } }),
      db.project.create({ data: { name: "Barrier", slug: "barrier", orgId: otherOrg.id } }),
      db.orgMember.createMany({
        data: [
          { orgId: org.id, userId: owner.id, role: "OWNER" },
          { orgId: org.id, userId: viewer.id, role: "VIEWER" },
          { orgId: otherOrg.id, userId: owner.id, role: "OWNER" },
          { orgId: otherOrg.id, userId: viewer.id, role: "VIEWER" },
        ],
      }),
    ]);
    const [addrA, addrB] = await Promise.all(tickets.map(startGateway));
    if (!addrA || !addrB) throw new Error("Both realtime gateways must listen");
    // A gateway subscribes to its private response channel and this shared request channel at activation.
    await expect
      .poll(async () => Number((await eventRedis.pubsub("NUMSUB", "socket.io-request#/#"))[1]), { timeout: 4_000 })
      .toBeGreaterThanOrEqual(2);

    const a = await connect(addrA, tickets[0], owner.id);
    const b = await connect(addrB, tickets[1], viewer.id);
    for (const client of [a, b]) {
      await expect(join(client.socket, project.id)).resolves.toEqual({ ok: true });
      await expect(join(client.socket, barrier.id)).resolves.toEqual({ ok: true });
    }

    const first = await publish(project, 1);
    const second = await publish(project, 2);
    const firstBarrier = await publish(barrier, 1);
    for (const client of [a, b]) {
      await waitFor(client.events, firstBarrier.eventId);
      expect(client.events).toEqual([first, second, firstBarrier]);
    }

    const revocations: { projectId: string }[] = [];
    b.socket.on("access:revoked", (event) => revocations.push(event));
    await new OrgService(db).removeMember(
      { orgId: org.id, userId: owner.id, role: "OWNER", minRole: "OWNER" },
      viewer.id,
    );
    await expect.poll(() => revocations, { timeout: 8_000 }).toEqual([{ projectId: project.id }]);
    await expect(join(b.socket, project.id)).resolves.toEqual({ ok: false, code: "NOT_FOUND" });

    a.socket.disconnect();
    const rejoined = await connect(addrA, tickets[0], owner.id);
    await expect(join(rejoined.socket, project.id)).resolves.toEqual({ ok: true });
    await expect(join(rejoined.socket, barrier.id)).resolves.toEqual({ ok: true });

    const third = await publish(project, 3);
    // Same publisher connection and WebSocket streams: observing the barrier bounds earlier delivery.
    const lastBarrier = await publish(barrier, 2);
    await Promise.all([waitFor(rejoined.events, lastBarrier.eventId), waitFor(b.events, lastBarrier.eventId)]);
    expect(rejoined.events).toEqual([third, lastBarrier]);
    expect(b.events).toEqual([first, second, firstBarrier, lastBarrier]);
  } finally {
    for (const socket of clients) socket.disconnect();
    try {
      await Promise.all(apps.map((app) => app.close()));
    } finally {
      eventRedis.disconnect();
      ticketRedisA.disconnect();
      ticketRedisB.disconnect();
    }
  }
});
