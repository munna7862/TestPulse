// Node 24 runs this isolated client process using built-in TypeScript stripping.
import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import type { RealtimeClientEvents, RealtimeServerEvents } from "@testpulse/shared";
import { io, type Socket } from "socket.io-client";
import { z } from "zod";

const sockets: Socket<RealtimeServerEvents, RealtimeClientEvents>[] = [];
const arrivals: { event: { eventId: string }; at: number }[][] = [];
let disconnects = 0;
const join = z.object({
  origin: z.literal("https://dashboard.testpulse.test"),
  address: z.string().regex(/^http:\/\/127\.0\.0\.1:\d+$/),
  tickets: z.array(z.string()).min(1).max(50),
  projectId: z.uuid(),
  deny: z.uuid(),
});
const finish = z.object({ events: z.array(z.object({ eventId: z.ulid() }).passthrough()).length(11) });

async function receive(input: unknown) {
  const group = join.safeParse(input);
  if (group.success) {
    const { origin, address, tickets, projectId, deny } = group.data;
    if (sockets.length + tickets.length > 1001) throw new Error("Client cap");
    await Promise.all(
      tickets.map(async (ticket) => {
        const socket: Socket<RealtimeServerEvents, RealtimeClientEvents> = io(address, {
          transports: ["websocket"],
          forceNew: true,
          autoConnect: false,
          reconnection: false,
          auth: { ticket },
          extraHeaders: { Origin: origin },
          timeout: 10000,
        });
        sockets.push(socket);
        const list: { event: { eventId: string }; at: number }[] = [];
        arrivals.push(list);
        socket.on("disconnect", () => disconnects++);
        socket.on("run:progress", (event) => {
          const at = performance.timeOrigin + performance.now();
          if (list.length > 11) process.exit(1);
          list.push({ event, at });
        });
        await new Promise<void>((resolve, reject) => {
          socket.once("connect", resolve);
          socket.once("connect_error", reject);
          socket.connect();
        });
        const granted: unknown = await socket.timeout(10000).emitWithAck("join:project", { projectId });
        const denied: unknown = await socket.timeout(10000).emitWithAck("join:project", { projectId: deny });
        if (!isDeepStrictEqual(granted, { ok: true })) throw new Error("own join");
        if (!isDeepStrictEqual(denied, { ok: false, code: "NOT_FOUND" })) throw new Error("foreign join");
      }),
    );
    process.send?.("joined");
    return;
  }
  const { events } = finish.parse(input);
  const deadline = performance.now() + 5000;
  while (performance.now() < deadline && arrivals.some((list, i) => list.length < (i === 0 ? 1 : 10))) await delay(25);
  await delay(500);
  const times: number[][] = Array.from({ length: 10 }, () => []);
  let unexpected = 0,
    duplicates = 0,
    invalid = 0,
    missing = 0,
    control = 0;
  for (const [i, list] of arrivals.entries()) {
    const seen = new Set<number>();
    for (const { at, event } of list) {
      const index = events.findIndex((expected) => expected.eventId === event.eventId);
      if (index < 0 || (i === 0) !== (index === 10)) {
        unexpected++;
        continue;
      }
      if (seen.has(index)) {
        duplicates++;
        continue;
      }
      seen.add(index);
      if (!isDeepStrictEqual(event, events[index])) invalid++;
      if (i === 0) control++;
      else times[index]?.push(at);
    }
    missing += (i === 0 ? 1 : 10) - seen.size;
  }
  process.send?.({
    distinct: new Set(sockets.map((s) => s.id)).size,
    disconnects,
    unexpected,
    duplicates,
    invalid,
    missing,
    control,
    times,
  });
}
process.on("disconnect", () => process.exit(0));
process.on("message", (input: unknown) => {
  void receive(input).catch((error: unknown) => {
    const allowed = [
      "own join",
      "foreign join",
      "websocket error",
      "timeout",
      "operation has timed out",
      "TICKET_INVALID",
      "invalid realtime ticket",
    ];
    const stage =
      error instanceof z.ZodError
        ? "IPC validation"
        : error instanceof Error && allowed.includes(error.message)
          ? error.message
          : "connection or delivery";
    console.error("Fanout failed", stage, {
      attempted: sockets.length,
      connected: sockets.filter((s) => s.connected).length,
      disconnects,
    });
    process.exit(1);
  });
});
