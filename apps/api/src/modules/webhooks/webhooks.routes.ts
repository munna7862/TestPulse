import type { PrismaClient } from "@testpulse/db";
import {
  CreatedWebhookResponseSchema,
  CreateWebhookBodySchema,
  ProjectParamsSchema,
  RotatedWebhookSecretResponseSchema,
  UpdateWebhookBodySchema,
  WebhookListResponseSchema,
  WebhookParamsSchema,
  WebhookResponseSchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { tenantContextOf } from "../../plugins/tenant-context";
import { WebhookService } from "./webhooks.service";

/** Webhook management for project admins (P07-S05 tasks 1 and 2; docs/api/rest-api.md). */
export function webhookRoutes(db: PrismaClient, encryptionKey: Buffer | undefined): FastifyPluginAsyncZod {
  return async (app) => {
    const service = new WebhookService(db, encryptionKey);
    const noStore = { "cache-control": "no-store" };

    app.get("/api/v1/projects/:projectId/webhooks", {
      schema: { params: ProjectParamsSchema, response: { 200: WebhookListResponseSchema } },
      handler: async (request) => ({ success: true as const, data: await service.list(tenantContextOf(request)) }),
    });

    app.post("/api/v1/projects/:projectId/webhooks", {
      schema: {
        params: ProjectParamsSchema,
        body: CreateWebhookBodySchema,
        response: { 201: CreatedWebhookResponseSchema },
      },
      handler: async (request, reply) => {
        const created = await service.create(tenantContextOf(request), request.body);
        return reply
          .code(201)
          .headers(noStore)
          .send({ success: true as const, data: created });
      },
    });

    app.patch("/api/v1/projects/:projectId/webhooks/:webhookId", {
      schema: { params: WebhookParamsSchema, body: UpdateWebhookBodySchema, response: { 200: WebhookResponseSchema } },
      handler: async (request) => ({
        success: true as const,
        data: await service.update(tenantContextOf(request), request.params.webhookId, request.body),
      }),
    });

    app.delete("/api/v1/projects/:projectId/webhooks/:webhookId", {
      schema: { params: WebhookParamsSchema },
      handler: async (request, reply) => {
        await service.remove(tenantContextOf(request), request.params.webhookId);
        return reply.code(204).send();
      },
    });

    app.post("/api/v1/projects/:projectId/webhooks/:webhookId/rotate-secret", {
      schema: { params: WebhookParamsSchema, response: { 200: RotatedWebhookSecretResponseSchema } },
      handler: async (request, reply) => {
        const secret = await service.rotateSecret(tenantContextOf(request), request.params.webhookId);
        return reply.headers(noStore).send({ success: true as const, data: { secret } });
      },
    });
  };
}
