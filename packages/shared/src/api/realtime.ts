import { z } from "zod";
import type { AnnotationCreatedEvent } from "../events/annotation";
import type { FlakyStateRealtimeEvent } from "../events/flaky";
import type { NotificationNewEvent } from "../events/notification";
import type { QuarantineChangedEvent } from "../events/quarantine";
import type { RunRealtimeEvent } from "../events/run";
import { ProjectIdSchema } from "./projects";

export const RealtimeTicketSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const RealtimeTicketResponseSchema = z.object({
  ticket: RealtimeTicketSchema,
  expiresAt: z.iso.datetime(),
});
export type RealtimeTicketResponse = z.infer<typeof RealtimeTicketResponseSchema>;

export const RealtimeHandshakeSchema = z.object({ ticket: RealtimeTicketSchema });

export const RealtimeProjectRequestSchema = z.object({ projectId: ProjectIdSchema });
type ProjectRequest = z.infer<typeof RealtimeProjectRequestSchema>;
type ProjectAck = { ok: true } | { ok: false; code: "NOT_FOUND" | "BUSY" | "LIMIT_REACHED" | "UNAVAILABLE" };
export interface RealtimeClientEvents {
  "join:project": (request: ProjectRequest, ack: (result: ProjectAck) => void) => void;
  "leave:project": (request: ProjectRequest, ack: (result: ProjectAck) => void) => void;
}

export type RealtimeServerEvents = {
  [Type in RunRealtimeEvent["type"]]: (event: Extract<RunRealtimeEvent, { type: Type }>) => void;
} & {
  "access:revoked": (request: ProjectRequest) => void;
  "testcase:flaky-changed": (event: FlakyStateRealtimeEvent) => void;
  "quarantine:changed": (event: QuarantineChangedEvent) => void;
  "annotation:created": (event: AnnotationCreatedEvent) => void;
  "notification:new": (event: NotificationNewEvent) => void;
};
