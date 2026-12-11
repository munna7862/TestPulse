import { findUserNotifications, markUserNotificationsRead, type PrismaClient, type User } from "@testpulse/db";
import {
  MarkAllNotificationsReadBodySchema,
  MarkNotificationsReadBodySchema,
  MarkNotificationsReadResponseSchema,
  NotificationListCursorSchema,
  NotificationListQuerySchema,
  NotificationListResponseSchema,
} from "@testpulse/shared";
import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { ApiEnv } from "../../env";
import { decodePageCursor, encodePageCursor } from "../../lib/page-cursor";
import { createAuthMiddleware } from "../auth/auth.middleware";
import type { RateLimitStore } from "../auth/rate-limiter";

export interface NotificationRoutesOptions {
  db: PrismaClient;
  env: ApiEnv;
  rateLimitStore?: RateLimitStore;
  now?: () => Date;
}

function authUserOf(request: FastifyRequest): User {
  if (!request.authUser) throw request.server.httpErrors.unauthorized("Authentication required.");
  return request.authUser;
}

/**
 * The notification center (docs/api/rest-api.md §2, P07-S01 tasks 5–6). Every route reads or changes only the
 * signed-in user's own notifications in organizations they still belong to; another user's id is simply not found.
 */
export function notificationRoutes({
  db,
  env,
  rateLimitStore,
  now = () => new Date(),
}: NotificationRoutesOptions): FastifyPluginAsyncZod {
  return async (app) => {
    const auth = createAuthMiddleware(db, env, rateLimitStore);

    app.get(
      "/api/v1/notifications",
      {
        preValidation: [auth.authenticateUser],
        schema: { querystring: NotificationListQuerySchema, response: { 200: NotificationListResponseSchema } },
      },
      async (request) => {
        const { orgId, unread, limit, cursor } = request.query;
        const after = cursor ? decodePageCursor(cursor, NotificationListCursorSchema) : undefined;
        const page = await findUserNotifications(db, {
          userId: authUserOf(request).id,
          ...(orgId ? { orgId } : {}),
          unreadOnly: unread === "true",
          limit,
          ...(after ? { after: { createdAt: new Date(after.createdAt), id: after.id } } : {}),
        });
        const last = page.rows.at(-1);
        return {
          success: true as const,
          data: page.rows.map((row) => ({
            id: row.id,
            orgId: row.orgId,
            projectId: row.projectId,
            type: row.type,
            title: row.title,
            body: row.body,
            linkPath: row.linkPath,
            readAt: row.readAt?.toISOString() ?? null,
            createdAt: row.createdAt.toISOString(),
          })),
          meta: {
            cursor:
              page.hasMore && last ? encodePageCursor({ createdAt: last.createdAt.toISOString(), id: last.id }) : null,
            limit,
            unreadCount: page.unreadCount,
          },
        };
      },
    );

    app.post(
      "/api/v1/notifications/read",
      {
        preValidation: [auth.authenticateUser, auth.validateCsrf],
        schema: { body: MarkNotificationsReadBodySchema, response: { 200: MarkNotificationsReadResponseSchema } },
      },
      async (request) => ({
        success: true as const,
        data: {
          updated: await markUserNotificationsRead(db, authUserOf(request).id, { ids: request.body.ids }, now()),
        },
      }),
    );

    app.post(
      "/api/v1/notifications/read-all",
      {
        preValidation: [auth.authenticateUser, auth.validateCsrf],
        schema: { body: MarkAllNotificationsReadBodySchema, response: { 200: MarkNotificationsReadResponseSchema } },
      },
      async (request) => ({
        success: true as const,
        data: {
          updated: await markUserNotificationsRead(
            db,
            authUserOf(request).id,
            request.body.orgId ? { orgId: request.body.orgId } : {},
            now(),
          ),
        },
      }),
    );
  };
}
