import type { PrismaClient } from "@testpulse/db";
import { ApiFailureSchema, StartRunBodySchema, StartRunResponseSchema } from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { apiKeyContextOf, createApiKeyAuthHook } from "../../plugins/api-key-auth";
import type { RealtimePublisher } from "../../realtime/publisher";
import type { RateLimitStore } from "../auth/rate-limiter";
import { registerIngestJsonParser } from "./ingest-json";
import { RunStartService } from "./run-start.service";

interface IngestOptions {
  db: PrismaClient;
  rateLimitStore: RateLimitStore;
  appUrl: string;
  publisher?: Pick<RealtimePublisher, "emit">;
  now?: () => Date;
}

export function ingestRoutes({
  db,
  rateLimitStore,
  appUrl,
  publisher,
  now = () => new Date(),
}: IngestOptions): FastifyPluginAsyncZod {
  const service = new RunStartService(db, now);
  return async (app) => {
    registerIngestJsonParser(app);
    app.addHook("onRequest", createApiKeyAuthHook({ db, rateLimitStore, now }));

    app.post("/api/v1/ingest/runs", {
      schema: {
        body: StartRunBodySchema,
        response: {
          200: StartRunResponseSchema,
          201: StartRunResponseSchema,
          400: ApiFailureSchema,
          401: ApiFailureSchema,
          409: ApiFailureSchema,
          413: ApiFailureSchema,
          429: ApiFailureSchema,
        },
      },
      handler: async (request, reply) => {
        const ctx = apiKeyContextOf(request);
        const { run, created, orgSlug, projectSlug } = await service.start(ctx, request.body);
        if (created && publisher) {
          try {
            await publisher.emit({
              type: "run:started",
              orgId: ctx.orgId,
              projectId: ctx.projectId,
              occurredAt: now().toISOString(),
              payload: {
                runId: run.id,
                runNumber: run.runNumber,
                branch: run.branch,
                commitSha: run.commitSha,
                startedAt: run.startedAt.toISOString(),
                shardTotal: run.shardTotal,
                ...(run.expectedTestCount === null ? {} : { expectedTestCount: run.expectedTestCount }),
              },
            });
          } catch {
            request.log.warn({ runId: run.id }, "failed to publish run:started");
          }
        }

        const dashboardUrl = new URL(
          `/o/${encodeURIComponent(orgSlug)}/p/${encodeURIComponent(projectSlug)}/runs/${run.runNumber}`,
          appUrl,
        ).href;
        return reply.code(created ? 201 : 200).send({
          success: true,
          data: { runId: run.id, runNumber: run.runNumber, dashboardUrl, created },
        });
      },
    });
  };
}
