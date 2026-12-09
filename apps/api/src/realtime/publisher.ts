import type { PrismaClient } from "@testpulse/db";
import { Emitter } from "@socket.io/redis-emitter";
import { RunRealtimeEventSchema, type RunRealtimeEvent } from "@testpulse/shared";
import { ulid } from "ulid";
import { projectRoom } from "./project-rooms";

type Unstamped<Event> = Event extends RunRealtimeEvent ? Omit<Event, "eventId" | "version"> : never;

interface RedisPublisher {
  publish(channel: string, packet: Buffer): Promise<number>;
}

export class RealtimePublisher {
  constructor(
    private readonly redis: RedisPublisher,
    private readonly resolveRoom: (event: RunRealtimeEvent) => Promise<string | null> = (event) =>
      Promise.resolve(`project:${event.projectId}`),
  ) {}

  /** Call after the transaction commits, using its UTC commit timestamp. */
  async emit(input: Unstamped<RunRealtimeEvent>): Promise<RunRealtimeEvent> {
    const event = RunRealtimeEventSchema.parse({ ...input, eventId: ulid(), version: 1 });
    const room = await this.resolveRoom(event);
    if (!room) return event;
    let publication: Promise<number> | undefined;
    // The emitter publishes synchronously and discards the Redis promise. Capture it per event
    // so a rejection is observable by this caller, even when several events are in flight.
    const emitter = new Emitter({
      publish: (channel: string, packet: Buffer) => {
        publication = this.redis.publish(channel, packet);
      },
    });
    emitter.to(room).emit(event.type, event);
    if (!publication) throw new Error("Socket.IO did not publish the run event");
    await publication;
    return event;
  }
}

/** Production routing never sends to an unversioned room or a deleted tenant. */
export function createVersionedRealtimePublisher(
  publish: RedisPublisher["publish"],
  db: Pick<PrismaClient, "project">,
): RealtimePublisher {
  return new RealtimePublisher({ publish }, async (event) => {
    const project = await db.project.findFirst({
      where: { id: event.projectId, orgId: event.orgId, deletedAt: null, org: { deletedAt: null } },
      select: { org: { select: { realtimeAccessVersion: true } } },
    });
    return project ? projectRoom(event.projectId, project.org.realtimeAccessVersion) : null;
  });
}
