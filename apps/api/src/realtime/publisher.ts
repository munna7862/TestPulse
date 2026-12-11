import { Emitter } from "@socket.io/redis-emitter";
import {
  AnnotationCreatedEventSchema,
  type AnnotationCreatedEvent,
  type AnnotationCreatedInput,
  FlakyStateRealtimeEventSchema,
  NotificationNewEventSchema,
  type NotificationNewEvent,
  type NotificationNewInput,
  QuarantineChangedEventSchema,
  type QuarantineChangedEvent,
  type QuarantineChangeInput,
  RunRealtimeEventSchema,
  type FlakyStateRealtimeEvent,
  type RunRealtimeEvent,
} from "@testpulse/shared";
import { ulid } from "ulid";
import { projectRoom } from "./project-rooms";

type ProjectEvent = RunRealtimeEvent | FlakyStateRealtimeEvent | QuarantineChangedEvent | AnnotationCreatedEvent;

type Unstamped<Event> = Event extends RunRealtimeEvent ? Omit<Event, "eventId" | "version"> : never;

interface RedisPublisher {
  publish(channel: string, packet: Buffer): Promise<number>;
}

export class RealtimePublisher {
  constructor(
    private readonly redis: RedisPublisher,
    private readonly resolveRoom: (event: ProjectEvent) => Promise<string | null> = (event) =>
      Promise.resolve(`project:${event.projectId}`),
  ) {}

  /** Call after the transaction commits, using its UTC commit timestamp. */
  async emit(input: Unstamped<RunRealtimeEvent>): Promise<RunRealtimeEvent> {
    const event = RunRealtimeEventSchema.parse({ ...input, eventId: ulid(), version: 1 });
    await this.publish(event);
    return event;
  }

  /** A durable event already has an ID; retry its original envelope. */
  async emitFlakyStateChange(event: FlakyStateRealtimeEvent): Promise<boolean> {
    return await this.publish(FlakyStateRealtimeEventSchema.parse(event));
  }

  /** Call after a quarantine transaction commits. */
  async emitQuarantineChange(input: QuarantineChangeInput): Promise<boolean> {
    return this.publish(
      QuarantineChangedEventSchema.parse({
        ...input,
        type: "quarantine:changed",
        version: 1,
        eventId: ulid(),
      }),
    );
  }

  /** Call after the comment commits. The project room gets IDs only. */
  async emitAnnotationCreated(input: AnnotationCreatedInput): Promise<boolean> {
    return this.publish(
      AnnotationCreatedEventSchema.parse({
        ...input,
        type: "annotation:created",
        version: 1,
        eventId: ulid(),
      }),
    );
  }

  /** Call after the notification commits. Only the recipient's own room hears it. */
  async emitNotificationNew(userId: string, input: NotificationNewInput): Promise<boolean> {
    const event = NotificationNewEventSchema.parse({ ...input, type: "notification:new", version: 1, eventId: ulid() });
    await this.publishTo(`user:${userId}`, event);
    return true;
  }

  private async publish(event: ProjectEvent): Promise<boolean> {
    const room = await this.resolveRoom(event);
    if (!room) return false;
    await this.publishTo(room, event);
    return true;
  }

  private async publishTo(room: string, event: ProjectEvent | NotificationNewEvent): Promise<void> {
    let publication: Promise<number> | undefined;
    // The emitter publishes synchronously and discards the Redis promise. Capture it per event
    // so a rejection is observable by this caller, even when several events are in flight.
    const emitter = new Emitter({
      publish: (channel: string, packet: Buffer) => {
        publication = this.redis.publish(channel, packet);
      },
    });
    emitter.to(room).emit(event.type, event);
    if (!publication) throw new Error("Socket.IO did not publish the realtime event");
    await publication;
  }
}

/** Production routing never sends to an unversioned room or a deleted tenant. */
export function createVersionedRealtimePublisher(
  publish: RedisPublisher["publish"],
  resolveVersion: (orgId: string, projectId: string) => Promise<number | null>,
): RealtimePublisher {
  return new RealtimePublisher({ publish }, async ({ orgId, projectId }) => {
    const version = await resolveVersion(orgId, projectId);
    return version === null ? null : projectRoom(projectId, version);
  });
}
