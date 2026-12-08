import { z } from "zod";

export const RealtimeTicketSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const RealtimeTicketResponseSchema = z.object({
  ticket: RealtimeTicketSchema,
  expiresAt: z.iso.datetime(),
});
export type RealtimeTicketResponse = z.infer<typeof RealtimeTicketResponseSchema>;
