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
export const EmailCategorySchema = z.enum(["quarantine", "mentions"]);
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
