import { z } from "zod";
import { OrgIdSchema } from "../api/orgs";

/** `notification:new`, sent only to the recipient's `user:{userId}` room. Title and link only; the body stays in REST. */
export const NotificationNewEventSchema = z.strictObject({
  eventId: z.ulid(),
  type: z.literal("notification:new"),
  version: z.literal(1),
  occurredAt: z.iso.datetime(),
  orgId: OrgIdSchema,
  payload: z.strictObject({
    notificationId: z.uuid(),
    type: z.string(),
    title: z.string(),
    linkPath: z.string(),
  }),
});

export type NotificationNewEvent = z.infer<typeof NotificationNewEventSchema>;
export type NotificationNewInput = Pick<NotificationNewEvent, "orgId" | "occurredAt" | "payload">;
