import type { PrismaClient } from "@testpulse/db";
import {
  ApiFailureSchema,
  CompleteRunBodySchema,
  CompleteRunResponseSchema,
  INGEST_RESULT_BATCH_BYTES,
  IngestRunParamsSchema,
  QuarantinedTestsQuerySchema,
  QuarantinedTestsResponseSchema,
  ResultsBatchBodySchema,
  ResultsBatchResponseSchema,
  RunSummaryResponseSchema,
  StartRunBodySchema,
  StartRunResponseSchema,
} from "@testpulse/shared";
import type { FastifyBaseLogger } from "fastify";
import { hasZodFastifySchemaValidationErrors, type FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { ApiError } from "../../lib/api-error";
import { apiKeyContextOf, createApiKeyAuthHook } from "../../plugins/api-key-auth";
import type { QueueClient } from "../../queues/registry";
import { dispatchRunCompletion } from "../../queues/run-completion";
import type { RealtimePublisher } from "../../realtime/publisher";
import type { RateLimitStore } from "../auth/rate-limiter";
import { registerIngestJsonParser } from "./ingest-json";
import { listQuarantinedIdentifiers } from "./quarantined-tests.service";
import { completeRun } from "./run-complete.service";
import { ingestResultBatch } from "./run-results.service";
import { readRunSummary } from "./run-summary.service";
import { RunStartService } from "./run-start.service";

interface IngestOptions {
  db: PrismaClient;
  rateLimitStore: RateLimitStore;
  appUrl: string;
  publisher?: Pick<RealtimePublisher, "emit">;
  queueClient?: Pick<QueueClient, "enqueue">;
  now?: () => Date;
}

export function ingestRoutes({
  db,
  rateLimitStore,
  appUrl,
  publisher,
  queueClient,
  now = () => new Date(),
}: IngestOptions): FastifyPluginAsyncZod {
  const service = new RunStartService(db, now);
  return async (app) => {
    registerIngestJsonParser(app);
    app.addHook("onRequest", createApiKeyAuthHook({ db, rateLimitStore, now }));

    app.get("/api/v1/ingest/quarantined-tests", {
      schema: {
        querystring: QuarantinedTestsQuerySchema,
        response: {
          200: QuarantinedTestsResponseSchema,
          400: ApiFailureSchema,
          401: ApiFailureSchema,
          429: ApiFailureSchema,
        },
      },
      handler: async (request, reply) => {
        const identifiers = await listQuarantinedIdentifiers(db, apiKeyContextOf(request));
        return reply
          .header("cache-control", "private, no-store")
          .send({ identifiers, generatedAt: now().toISOString() });
      },
    });

    app.get("/api/v1/ingest/runs/:runId/summary", {
      schema: {
        params: IngestRunParamsSchema,
        response: {
          200: RunSummaryResponseSchema,
          400: ApiFailureSchema,
          401: ApiFailureSchema,
          404: ApiFailureSchema,
          429: ApiFailureSchema,
        },
      },
      handler: async (request, reply) => {
        const summary = await readRunSummary(db, apiKeyContextOf(request), request.params.runId, appUrl, now());
        return reply.header("cache-control", "private, no-store").send({ success: true, data: summary });
      },
    });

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
        if (created) {
          await publishRunEvent(publisher, request.log, {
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

    app.post("/api/v1/ingest/runs/:runId/results", {
      bodyLimit: INGEST_RESULT_BATCH_BYTES,
      attachValidation: true,
      schema: {
        params: IngestRunParamsSchema,
        body: ResultsBatchBodySchema,
        response: {
          200: ResultsBatchResponseSchema,
          400: ApiFailureSchema,
          401: ApiFailureSchema,
          404: ApiFailureSchema,
          409: ApiFailureSchema,
          413: ApiFailureSchema,
          429: ApiFailureSchema,
        },
      },
      handler: async (request, reply) => {
        if (request.validationError) {
          throw resultBatchValidationError(request.validationError);
        }
        const ctx = apiKeyContextOf(request);
        const { accepted, counters, event } = await ingestResultBatch(db, ctx, request.params.runId, request.body, now);
        if (event) {
          await publishRunEvent(publisher, request.log.child({ batchId: request.body.batchId }), {
            type: "run:progress",
            orgId: ctx.orgId,
            projectId: ctx.projectId,
            occurredAt: now().toISOString(),
            payload: event,
          });
        }
        return reply.send({ success: true, data: { accepted, counters } });
      },
    });

    app.post("/api/v1/ingest/runs/:runId/complete", {
      schema: {
        params: IngestRunParamsSchema,
        body: CompleteRunBodySchema,
        response: {
          200: CompleteRunResponseSchema,
          400: ApiFailureSchema,
          401: ApiFailureSchema,
          404: ApiFailureSchema,
          409: ApiFailureSchema,
          413: ApiFailureSchema,
          429: ApiFailureSchema,
        },
      },
      handler: async (request, reply) => {
        const { orgId, projectId, apiKeyId } = apiKeyContextOf(request);
        const { runId } = request.params;
        const { response, event } = await completeRun(db, { orgId, projectId, apiKeyId }, runId, request.body, now);
        if (event) {
          await publishRunEvent(publisher, request.log, {
            type: "run:completed",
            orgId,
            projectId,
            occurredAt: now().toISOString(),
            payload: event,
          });
        }
        if (queueClient && event) {
          try {
            await dispatchRunCompletion(db, queueClient, { orgId, projectId, runId });
          } catch {
            request.log.warn({ runId }, "run completion jobs remain pending");
          }
        }
        return reply.send({ success: true, data: response });
      },
    });
  };
}

function resultBatchValidationError(error: Error): Error {
  if (!hasZodFastifySchemaValidationErrors(error)) return error;
  const issues = error.validation.map((issue) => ({
    path: issue.instancePath,
    message: issue.message ?? "Invalid value",
  }));
  const items = issues.flatMap(({ path, message }) => {
    const index = /^\/results\/(\d+)(?:\/|$)/.exec(path)?.[1];
    return index === undefined ? [] : [{ index: Number(index), path, message }];
  });
  return new ApiError(400, "Request validation failed", "VALIDATION_ERROR", { items, issues });
}

async function publishRunEvent(
  publisher: IngestOptions["publisher"],
  log: FastifyBaseLogger,
  event: Parameters<RealtimePublisher["emit"]>[0],
) {
  if (!publisher) return;
  try {
    await publisher.emit(event);
  } catch {
    log.warn({ runId: event.payload.runId }, `failed to publish ${event.type}`);
  }
}
