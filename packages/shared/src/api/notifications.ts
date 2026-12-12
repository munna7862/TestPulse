import { z } from "zod";
import { apiSuccess } from "./envelope";
import { OrgIdSchema } from "./orgs";

const notificationId = z.uuid();
const pageLimit = z
  .string()
  .regex(/^[1-9]\d{0,2}$/u)
  .transform(Number)
  .pipe(z.int().max(100))
  .default(20);
const pageCursor = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[A-Za-z0-9_-]+$/u)
  .optional();

/** `GET /api/v1/notifications`: the signed-in user's own notifications, newest first. */
export const NotificationListQuerySchema = z.strictObject({
  orgId: OrgIdSchema.optional(),
  unread: z.enum(["true"]).optional(),
  limit: pageLimit,
  cursor: pageCursor,
});

export const NotificationListCursorSchema = z.strictObject({ createdAt: z.iso.datetime(), id: notificationId });

export const NotificationSchema = z.strictObject({
  id: notificationId,
  orgId: OrgIdSchema,
  projectId: z.uuid().nullable(),
  type: z.string(),
  title: z.string(),
  body: z.string(),
  linkPath: z.string(),
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

export const NotificationListResponseSchema = z.strictObject({
  success: z.literal(true),
  data: z.array(NotificationSchema),
  meta: z.strictObject({
    cursor: z.string().nullable(),
    limit: z.int().min(1).max(100),
    unreadCount: z.int().nonnegative(),
  }),
});

export const MarkNotificationsReadBodySchema = z.strictObject({
  ids: z.array(notificationId).min(1).max(100),
});

export const MarkAllNotificationsReadBodySchema = z.strictObject({ orgId: OrgIdSchema.optional() });

export const MarkNotificationsReadResponseSchema = z.strictObject({
  success: z.literal(true),
  data: z.strictObject({ updated: z.int().nonnegative() }),
});

export type Notification = z.infer<typeof NotificationSchema>;
export type NotificationListResponse = z.infer<typeof NotificationListResponseSchema>;

/**
 * Notification email categories a user can unsubscribe from with one click (P07-S02 task 5).
 * Security email (verification, password reset, invitations) has no category and cannot be unsubscribed.
 */
export const EmailCategorySchema = z.enum(["quarantine", "mentions", "runs"]);
export type EmailCategory = z.infer<typeof EmailCategorySchema>;

const unsubscribeToken = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9._-]+$/u);

/** `GET /api/v1/unsubscribe?token=`: checks a link without changing anything (mail scanners prefetch links). */
export const UnsubscribeQuerySchema = z.strictObject({ token: unsubscribeToken });

/** `POST /api/v1/unsubscribe?token=`: RFC 8058 one-click (`List-Unsubscribe=One-Click` form body) or the web page. */
export const UnsubscribeBodySchema = z.object({ "List-Unsubscribe": z.literal("One-Click").optional() }).nullish();

export const UnsubscribeResponseSchema = apiSuccess(
  z.strictObject({ category: EmailCategorySchema, unsubscribed: z.boolean() }),
);

/** Notification types a member can tune per project (P07-S03). Add new types here with an explicit default. */
export const NOTIFICATION_EVENT_TYPES = [
  "quarantine.created",
  "quarantine.closed",
  "quarantine.sla_warning",
  "quarantine.sla_escalated",
  "quarantine.overdue",
  "annotation.mentioned",
] as const;
export const NotificationEventTypeSchema = z.enum(NOTIFICATION_EVENT_TYPES);
export type NotificationEventType = z.infer<typeof NotificationEventTypeSchema>;

export const NotificationChannelSchema = z.enum(["IN_APP", "EMAIL"]);
export type NotificationChannel = z.infer<typeof NotificationChannelSchema>;

/** Channels used when a member has not chosen: everything on, so nobody silently misses a notification. */
export const DEFAULT_NOTIFICATION_CHANNELS: readonly NotificationChannel[] = ["IN_APP", "EMAIL"];

const channelList = z
  .array(NotificationChannelSchema)
  .max(2)
  .refine((channels) => new Set(channels).size === channels.length, "List each channel once.");

export const NotificationPreferenceSchema = z.strictObject({
  eventType: NotificationEventTypeSchema,
  channels: channelList,
  /** True when the member has not chosen and the defaults apply. */
  isDefault: z.boolean(),
});

/** `GET /api/v1/projects/:projectId/notification-preferences`: one entry per type, in a fixed order. */
export const NotificationPreferencesResponseSchema = apiSuccess(z.array(NotificationPreferenceSchema));

/** `PUT /api/v1/projects/:projectId/notification-preferences`: sets the listed types; others stay as they are. */
export const UpdateNotificationPreferencesBodySchema = z.strictObject({
  preferences: z
    .array(z.strictObject({ eventType: NotificationEventTypeSchema, channels: channelList }))
    .min(1)
    .max(NOTIFICATION_EVENT_TYPES.length)
    .refine(
      (items) => new Set(items.map((item) => item.eventType)).size === items.length,
      "List each notification type once.",
    ),
});

export type NotificationPreference = z.infer<typeof NotificationPreferenceSchema>;
export type UpdateNotificationPreferencesBody = z.infer<typeof UpdateNotificationPreferencesBodySchema>;
