import type { PrismaClient } from "@testpulse/db";
import {
  NotificationPreferencesResponseSchema,
  ProjectParamsSchema,
  UpdateNotificationPreferencesBodySchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { projectIdOf, tenantContextOf } from "../../../plugins/tenant-context";
import {
  readNotificationDefaults,
  readNotificationPreferences,
  updateNotificationDefaults,
  updateNotificationPreferences,
} from "./notification-preferences.service";

/** A member's own notification preferences and the project defaults (P07-S03 tasks 1, 2 and 5, API side). */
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

    app.get("/api/v1/projects/:projectId/notification-defaults", {
      schema: { params: ProjectParamsSchema, response: { 200: NotificationPreferencesResponseSchema } },
      handler: async (request) => {
        const ctx = tenantContextOf(request);
        return readNotificationDefaults(db, { orgId: ctx.orgId, userId: ctx.userId, projectId: projectIdOf(ctx) });
      },
    });

    app.put("/api/v1/projects/:projectId/notification-defaults", {
      schema: {
        params: ProjectParamsSchema,
        body: UpdateNotificationPreferencesBodySchema,
        response: { 200: NotificationPreferencesResponseSchema },
      },
      handler: async (request) => {
        const ctx = tenantContextOf(request);
        return updateNotificationDefaults(
          db,
          { orgId: ctx.orgId, userId: ctx.userId, projectId: projectIdOf(ctx) },
          request.body,
        );
      },
    });
  };
}
