import { z } from "zod";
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
