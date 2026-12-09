import { z } from "zod";
import type { RunRealtimeEvent } from "../events/run";

export const RealtimeTicketSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const RealtimeTicketResponseSchema = z.object({
  ticket: RealtimeTicketSchema,
  expiresAt: z.iso.datetime(),
});
export type RealtimeTicketResponse = z.infer<typeof RealtimeTicketResponseSchema>;

export const RealtimeHandshakeSchema = z.object({ ticket: RealtimeTicketSchema });

export type RealtimeServerEvents = {
  [Type in RunRealtimeEvent["type"]]: (event: Extract<RunRealtimeEvent, { type: Type }>) => void;
};
