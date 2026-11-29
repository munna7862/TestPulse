import { Emitter } from "@socket.io/redis-emitter";
import { RunRealtimeEventSchema, type RunRealtimeEvent } from "@testpulse/shared";
import { ulid } from "ulid";

type Unstamped<Event> = Event extends RunRealtimeEvent ? Omit<Event, "eventId" | "version"> : never;

interface RedisPublisher {
  publish(channel: string, packet: Buffer): Promise<number>;
}

export class RealtimePublisher {
  constructor(private readonly redis: RedisPublisher) {}

  /** Call after the transaction commits, using its UTC commit timestamp. */
  async emit(input: Unstamped<RunRealtimeEvent>): Promise<RunRealtimeEvent> {
    const event = RunRealtimeEventSchema.parse({ ...input, eventId: ulid(), version: 1 });
    let publication: Promise<number> | undefined;
    // The emitter publishes synchronously and discards the Redis promise. Capture it per event
    // so a rejection is observable by this caller, even when several events are in flight.
    const emitter = new Emitter({
      publish: (channel: string, packet: Buffer) => {
        publication = this.redis.publish(channel, packet);
      },
    });
    emitter.to(`project:${event.projectId}`).emit(event.type, event);
    if (!publication) throw new Error("Socket.IO did not publish the run event");
    await publication;
    return event;
  }
}
