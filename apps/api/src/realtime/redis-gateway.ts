import { createAdapter } from "@socket.io/redis-adapter";
import type { FastifyInstance } from "fastify";
import { Redis } from "ioredis";
import { registerRealtimeGateway } from "./gateway";
import type { ResolveProjectRoomAccess } from "../plugins/tenant-context";
import type { RealtimeTicketStore } from "./ticket-store";

export function createRealtimeAdapterClient(url: string): Redis {
  return new Redis(url, {
    lazyConnect: true,
    enableOfflineQueue: false,
    autoResubscribe: false,
    autoResendUnfulfilledCommands: false,
    commandTimeout: 2_000,
  });
}

export function registerRedisRealtimeGateway(
  app: FastifyInstance,
  options: {
    webOrigin: string;
    tickets: Pick<RealtimeTicketStore, "redeem">;
    publisher: Redis;
    subscriber: Redis;
    projectAccess?: ResolveProjectRoomAccess;
  },
): void {
  const { publisher, subscriber } = options;
  let stopping = false;
  let generation = 0;
  let attemptedGeneration = -1;
  let subscribed = false;
  const isAvailable = () => !stopping && subscribed && publisher.status === "ready" && subscriber.status === "ready";

  const io = registerRealtimeGateway(app, {
    webOrigin: options.webOrigin,
    tickets: options.tickets,
    isAvailable,
    ...(options.projectAccess ? { projectAccess: options.projectAccess } : {}),
  });
  const warn = () => app.log.warn("Realtime adapter Redis command unavailable");
  const observe = <T>(command: Promise<T>): Promise<T> => {
    // The upstream adapter doesn't await subscription, unsubscription or publish promises.
    void command.catch(warn);
    return command;
  };
  const pub = {
    on: publisher.on.bind(publisher),
    off: publisher.off.bind(publisher),
    listenerCount: publisher.listenerCount.bind(publisher),
    send_command: (command: string, args: string[], callback: (error?: Error | null, result?: unknown) => void) =>
      observe(publisher.call(command, args, callback)),
    publish: (channel: string, message: string | Buffer) => observe(publisher.publish(channel, message)),
  };

  const activate = () => {
    if (
      stopping ||
      publisher.status !== "ready" ||
      subscriber.status !== "ready" ||
      attemptedGeneration === generation
    ) {
      return;
    }
    const attempt = generation;
    attemptedGeneration = attempt;
    const subscriptions: Promise<unknown>[] = [];
    const track = (command: Promise<unknown>) => {
      subscriptions.push(observe(command));
      return command;
    };

    // The previous adapter has no live sockets after a Redis disconnect. Reinstall subscriptions
    // explicitly on the new subscriber connection and don't accept clients until Redis acks them.
    void Promise.resolve(io.sockets.adapter.close()).catch(warn);
    io.adapter(
      createAdapter(pub, {
        on: subscriber.on.bind(subscriber),
        off: subscriber.off.bind(subscriber),
        psubscribe: (pattern: string) => track(subscriber.psubscribe(pattern)),
        subscribe: (channels: string[]) => track(subscriber.subscribe(...channels)),
        punsubscribe: (pattern: string) => observe(subscriber.punsubscribe(pattern)),
        unsubscribe: (channels: string[]) => observe(subscriber.unsubscribe(...channels)),
      }),
    );
    void Promise.allSettled(subscriptions).then((results) => {
      if (!stopping && attempt === generation) {
        subscribed = results.length > 0 && results.every((result) => result.status === "fulfilled");
      }
    });
  };

  publisher.on("close", () => io.local.disconnectSockets(true));
  subscriber.on("close", () => {
    generation++;
    subscribed = false;
    io.local.disconnectSockets(true);
  });
  app.addHook("preClose", async () => {
    stopping = true;
  });
  app.addHook("onClose", async () => {
    subscriber.disconnect();
    publisher.disconnect();
  });
  for (const client of [publisher, subscriber]) {
    client.on("error", warn);
    client.on("ready", activate);
    // Failure is handled without making HTTP startup dependent on Redis.
    void client.connect().catch(warn);
  }
}
