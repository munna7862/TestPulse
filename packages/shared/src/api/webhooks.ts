import { z } from "zod";
import { apiSuccess } from "./envelope";
import { OrgIdSchema } from "./orgs";
import { ProjectIdSchema } from "./projects";

/** Domain events a webhook can subscribe to (master plan §6.2). Add new types at the end. */
export const WEBHOOK_EVENT_TYPES = [
  "run.failed",
  "run.recovered",
  "test.flaky_detected",
  "quarantine.created",
  "quarantine.closed",
  "quarantine.sla_warning",
  "quarantine.sla_escalated",
  "quarantine.overdue",
] as const;
export const WebhookEventTypeSchema = z.enum(WEBHOOK_EVENT_TYPES);
export type WebhookEventType = z.infer<typeof WebhookEventTypeSchema>;

export const MAX_WEBHOOKS_PER_PROJECT = 10;

export const WebhookParamsSchema = z.object({ projectId: z.string(), webhookId: z.string() });
export type WebhookParams = z.infer<typeof WebhookParamsSchema>;

/** HTTPS only and no user name or password. The API also refuses local and private hosts (P07-S05 task 4). */
export const WebhookUrlSchema = z
  .url({ protocol: /^https$/, hostname: z.regexes.domain })
  .max(2048)
  .refine((value) => !/^https:\/\/[^/?#]*@/i.test(value), { message: "The URL must not contain credentials" });

const WebhookEventsSchema = z
  .array(WebhookEventTypeSchema)
  .min(1, "Choose at least one event")
  .max(WEBHOOK_EVENT_TYPES.length)
  .refine((events) => new Set(events).size === events.length, { message: "Events must not repeat" });

export const CreateWebhookBodySchema = z.strictObject({
  url: WebhookUrlSchema,
  events: WebhookEventsSchema,
  active: z.boolean().default(true),
});
export type CreateWebhookBody = z.infer<typeof CreateWebhookBodySchema>;

export const UpdateWebhookBodySchema = z
  .strictObject({
    url: WebhookUrlSchema.optional(),
    events: WebhookEventsSchema.optional(),
    active: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { message: "Change at least one field" });
export type UpdateWebhookBody = z.infer<typeof UpdateWebhookBodySchema>;

export const WebhookSchema = z.strictObject({
  id: z.uuid(),
  projectId: z.uuid(),
  url: z.string(),
  events: z.array(WebhookEventTypeSchema),
  active: z.boolean(),
  createdById: z.uuid(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Webhook = z.infer<typeof WebhookSchema>;

/** The signing secret, returned only when a webhook is created or its secret is rotated. */
export const WebhookSecretSchema = z.string().regex(/^whsec_[A-Za-z0-9_-]{43}$/);

export const WebhookListResponseSchema = apiSuccess(z.array(WebhookSchema));
export const WebhookResponseSchema = apiSuccess(WebhookSchema);
export const CreatedWebhookResponseSchema = apiSuccess(WebhookSchema.extend({ secret: WebhookSecretSchema }));
export type CreatedWebhook = z.infer<typeof CreatedWebhookResponseSchema>["data"];
export const RotatedWebhookSecretResponseSchema = apiSuccess(z.strictObject({ secret: WebhookSecretSchema }));

/** The body every delivery sends; `type` is a subscribed event or `webhook.test` for a test event. */
export const WebhookEventPayloadSchema = z.strictObject({
  id: z.uuid(),
  type: z.union([WebhookEventTypeSchema, z.literal("webhook.test")]),
  createdAt: z.iso.datetime(),
  data: z.record(z.string(), z.unknown()),
});
export type WebhookEventPayload = z.infer<typeof WebhookEventPayloadSchema>;

export const WebhookTestResponseSchema = apiSuccess(z.strictObject({ deliveryId: z.uuid(), eventId: z.uuid() }));

/** Queue job for one delivery attempt; the row holds the payload, so only identifiers travel. */
export const WebhookDeliveryJobSchema = z.strictObject({
  orgId: OrgIdSchema,
  projectId: ProjectIdSchema,
  deliveryId: z.uuid(),
});
export type WebhookDeliveryJob = z.infer<typeof WebhookDeliveryJobSchema>;

export const WEBHOOK_DELIVERY_RETENTION_DAYS = 30;

export const WebhookDeliveryParamsSchema = WebhookParamsSchema.extend({ deliveryId: z.string() });

export const WebhookDeliveryListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(512).optional(),
});
export const WebhookDeliveryCursorSchema = z.strictObject({ createdAt: z.iso.datetime(), id: z.uuid() });

/** One delivery in the log: the last attempt's result, and when the next one is due while it is pending. */
export const WebhookDeliverySchema = z.strictObject({
  id: z.uuid(),
  eventId: z.uuid(),
  eventType: z.string(),
  status: z.enum(["PENDING", "SUCCEEDED", "FAILED"]),
  attempts: z.int().nonnegative(),
  responseCode: z.int().nullable(),
  latencyMs: z.int().nullable(),
  error: z.string().nullable(),
  nextAttemptAt: z.iso.datetime().nullable(),
  deliveredAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type WebhookDelivery = z.infer<typeof WebhookDeliverySchema>;
export const WebhookDeliveryListResponseSchema = apiSuccess(z.array(WebhookDeliverySchema));
export const WebhookDeliveryResponseSchema = apiSuccess(WebhookDeliverySchema);
