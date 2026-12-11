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
  WebhookTestResponseSchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { projectIdOf, tenantContextOf } from "../../plugins/tenant-context";
import type { QueueClient } from "../../queues/registry";
import { WebhookService } from "./webhooks.service";

/** Webhook management for project admins (P07-S05 tasks 1 and 2; docs/api/rest-api.md). */
export function webhookRoutes(
  db: PrismaClient,
  encryptionKey: Buffer | undefined,
  queueClient?: Pick<QueueClient, "enqueue">,
): FastifyPluginAsyncZod {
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

    app.post("/api/v1/projects/:projectId/webhooks/:webhookId/test", {
      schema: { params: WebhookParamsSchema, response: { 202: WebhookTestResponseSchema } },
      handler: async (request, reply) => {
        const ctx = tenantContextOf(request);
        const queued = await service.sendTestEvent(ctx, request.params.webhookId);
        // The delivery row is committed; if Redis is unavailable the minute sweep sends it instead.
        await queueClient
          ?.enqueue(
            "webhook.deliver",
            { orgId: ctx.orgId, projectId: projectIdOf(ctx), deliveryId: queued.deliveryId },
            { jobId: `webhook.deliver_${queued.deliveryId}_0` },
          )
          .catch((error: unknown) => request.log.warn({ err: error }, "webhook test event left for the sweep"));
        return reply.code(202).send({ success: true as const, data: queued });
      },
    });
  };
}
