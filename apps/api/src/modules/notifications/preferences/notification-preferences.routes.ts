import type { PrismaClient } from "@testpulse/db";
import {
  NotificationPreferencesResponseSchema,
  ProjectParamsSchema,
  UpdateNotificationPreferencesBodySchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { projectIdOf, tenantContextOf } from "../../../plugins/tenant-context";
import { readNotificationPreferences, updateNotificationPreferences } from "./notification-preferences.service";

/** The signed-in member's own notification preferences in one project (P07-S03 tasks 1–2, API side). */
export function notificationPreferenceRoutes(db: PrismaClient): FastifyPluginAsyncZod {
  return async (app) => {
    app.get("/api/v1/projects/:projectId/notification-preferences", {
      schema: { params: ProjectParamsSchema, response: { 200: NotificationPreferencesResponseSchema } },
      handler: async (request) => {
        const ctx = tenantContextOf(request);
        return readNotificationPreferences(db, { orgId: ctx.orgId, userId: ctx.userId, projectId: projectIdOf(ctx) });
      },
    });

    app.put("/api/v1/projects/:projectId/notification-preferences", {
      schema: {
        params: ProjectParamsSchema,
        body: UpdateNotificationPreferencesBodySchema,
        response: { 200: NotificationPreferencesResponseSchema },
      },
      handler: async (request) => {
        const ctx = tenantContextOf(request);
        return updateNotificationPreferences(
          db,
          { orgId: ctx.orgId, userId: ctx.userId, projectId: projectIdOf(ctx) },
          request.body,
        );
      },
    });
  };
}
