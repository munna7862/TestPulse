import type { PrismaClient } from "@testpulse/db";
import {
  BulkQuarantineBodySchema,
  BulkQuarantineResponseSchema,
  ChangeQuarantineBodySchema,
  ChangeQuarantineResponseSchema,
  CreateQuarantineBodySchema,
  OpenQuarantineResponseSchema,
  ProjectQuarantineListParamsSchema,
  ProjectQuarantineParamsSchema,
  ProjectTestCaseParamsSchema,
  QuarantineDetailQuerySchema,
  QuarantineDetailResponseSchema,
  QuarantineExportQuerySchema,
  QuarantineListQuerySchema,
  QuarantineListResponseSchema,
  QuarantineMetricsResponseSchema,
  type BulkQuarantineItem,
  type QuarantineChangeInput,
  type QuarantineStatus,
} from "@testpulse/shared";
import type { FastifyBaseLogger } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { ApiError } from "../../lib/api-error";
import { projectIdOf, tenantContextOf } from "../../plugins/tenant-context";
import type { RealtimePublisher } from "../../realtime/publisher";
import { changeQuarantine } from "./change-quarantine.service";
import { openQuarantine } from "./open-quarantine.service";
import { readQuarantineDetail } from "./quarantine-detail.service";
import { exportQuarantines } from "./quarantine-export.service";
import { listQuarantines } from "./quarantine-list.service";
import { readQuarantineMetrics } from "./quarantine-metrics.service";

type QuarantinePublisher = Partial<Pick<RealtimePublisher, "emitQuarantineChange">>;

async function publishCommittedChange(
  publisher: QuarantinePublisher | undefined,
  log: FastifyBaseLogger,
  scope: Pick<QuarantineChangeInput, "orgId" | "projectId" | "occurredAt">,
  record: { id: string; testCaseId: string; status: QuarantineStatus; assigneeId: string | null },
) {
  // A delivery failure must not affect the response to an already committed change.
  try {
    await publisher?.emitQuarantineChange?.({
      ...scope,
      payload: {
        quarantineId: record.id,
        testCaseId: record.testCaseId,
        status: record.status,
        ...(record.assigneeId === null ? {} : { assigneeId: record.assigneeId }),
      },
    });
  } catch {
    log.warn({ projectId: scope.projectId, quarantineId: record.id }, "quarantine realtime delivery failed");
  }
}

function bulkItemError(id: string, error: unknown, log: FastifyBaseLogger): BulkQuarantineItem {
  if (error instanceof ApiError) {
    switch (error.statusCode) {
      case 404:
        return { id, ok: false, error: { code: "NOT_FOUND", message: "Quarantine not found." } };
      case 403:
        return {
          id,
          ok: false,
          error: { code: "FORBIDDEN", message: "Your role does not allow changing a quarantine." },
        };
      case 400:
        return { id, ok: false, error: { code: "VALIDATION_ERROR", message: error.message } };
      case 409:
        return { id, ok: false, error: { code: "CONFLICT", message: "This quarantine cannot make that transition." } };
    }
  }
  log.error({ quarantineId: id }, "quarantine bulk item outcome unknown");
  return { id, ok: false, error: { code: "OUTCOME_UNKNOWN", message: "Check this quarantine before retrying." } };
}

export function quarantineRoutes(db: PrismaClient, publisher?: QuarantinePublisher): FastifyPluginAsyncZod {
  return async (app) => {
    app.post("/api/v1/projects/:projectId/test-cases/:testCaseId/quarantine", {
      schema: {
        params: ProjectTestCaseParamsSchema,
        body: CreateQuarantineBodySchema,
        response: { 201: OpenQuarantineResponseSchema },
      },
      handler: async (request, reply) => {
        const ctx = tenantContextOf(request);
        const { orgId, userId } = ctx;
        const projectId = projectIdOf(ctx);
        const record = await openQuarantine(db, { orgId, userId, projectId }, request.params.testCaseId, request.body);
        const createdAt = record.createdAt.toISOString();
        void publishCommittedChange(publisher, request.log, { orgId, projectId, occurredAt: createdAt }, record);

        return reply.code(201).send({
          success: true,
          data: {
            id: record.id,
            projectId,
            testCaseId: record.testCaseId,
            status: "ACTIVE",
            reason: record.reason,
            assigneeId: record.assigneeId,
            createdById: record.createdById,
            slaDueAt: record.slaDueAt.toISOString(),
            createdAt,
          },
        });
      },
    });

    app.get("/api/v1/projects/:projectId/quarantines", {
      schema: {
        params: ProjectQuarantineListParamsSchema,
        querystring: QuarantineListQuerySchema,
        response: { 200: QuarantineListResponseSchema },
      },
      handler: async (request) => {
        const ctx = tenantContextOf(request);
        const { orgId, userId } = ctx;
        const projectId = projectIdOf(ctx);
        return listQuarantines(db, { orgId, userId, projectId }, request.query);
      },
    });

    app.get("/api/v1/projects/:projectId/quarantines/export.csv", {
      schema: {
        params: ProjectQuarantineListParamsSchema,
        querystring: QuarantineExportQuerySchema,
      },
      handler: async (request, reply) => {
        const ctx = tenantContextOf(request);
        const { orgId, userId } = ctx;
        const projectId = projectIdOf(ctx);
        const csv = await exportQuarantines(db, { orgId, projectId, userId }, request.query);
        return reply
          .type("text/csv; charset=utf-8")
          .header("Content-Disposition", 'attachment; filename="quarantines.csv"')
          .header("Cache-Control", "private, no-store")
          .header("X-Content-Type-Options", "nosniff")
          .send(Buffer.from(csv, "utf8"));
      },
    });

    app.get("/api/v1/projects/:projectId/quarantines/metrics", {
      schema: {
        params: ProjectQuarantineListParamsSchema,
        response: { 200: QuarantineMetricsResponseSchema },
      },
      handler: async (request) => {
        const ctx = tenantContextOf(request);
        const { orgId, userId } = ctx;
        const projectId = projectIdOf(ctx);
        return readQuarantineMetrics(db, { orgId, userId, projectId });
      },
    });

    app.get("/api/v1/projects/:projectId/quarantines/:quarantineId", {
      schema: {
        params: ProjectQuarantineParamsSchema,
        querystring: QuarantineDetailQuerySchema,
        response: { 200: QuarantineDetailResponseSchema },
      },
      handler: async (request) => {
        const ctx = tenantContextOf(request);
        const { orgId, userId } = ctx;
        const projectId = projectIdOf(ctx);
        return readQuarantineDetail(db, { orgId, userId, projectId }, request.params.quarantineId, request.query);
      },
    });

    app.post("/api/v1/projects/:projectId/quarantines/bulk", {
      schema: {
        params: ProjectQuarantineListParamsSchema,
        body: BulkQuarantineBodySchema,
        response: { 200: BulkQuarantineResponseSchema },
      },
      handler: async (request) => {
        const ctx = tenantContextOf(request);
        const { orgId, userId } = ctx;
        const projectId = projectIdOf(ctx);
        const { quarantineIds, action } = request.body;
        const data: BulkQuarantineItem[] = [];
        // Independent transactions keep partial results and avoid holding multiple case locks at once.
        for (const id of quarantineIds) {
          try {
            const record = await changeQuarantine(db, { orgId, userId, projectId }, id, action);
            if (record.changed) {
              const occurredAt = record.updatedAt.toISOString();
              void publishCommittedChange(publisher, request.log, { orgId, projectId, occurredAt }, record);
            }
            data.push({ id, ok: true, status: record.status, assigneeId: record.assigneeId, changed: record.changed });
          } catch (error) {
            data.push(bulkItemError(id, error, request.log));
          }
        }
        return { success: true as const, data };
      },
    });

    app.patch("/api/v1/projects/:projectId/quarantines/:quarantineId", {
      schema: {
        params: ProjectQuarantineParamsSchema,
        body: ChangeQuarantineBodySchema,
        response: { 200: ChangeQuarantineResponseSchema },
      },
      handler: async (request, reply) => {
        const ctx = tenantContextOf(request);
        const { orgId, userId } = ctx;
        const projectId = projectIdOf(ctx);
        const record = await changeQuarantine(
          db,
          { orgId, userId, projectId },
          request.params.quarantineId,
          request.body,
        );
        const updatedAt = record.updatedAt.toISOString();
        if (record.changed) {
          void publishCommittedChange(publisher, request.log, { orgId, projectId, occurredAt: updatedAt }, record);
        }
        return reply.code(200).send({
          success: true,
          data: {
            id: record.id,
            projectId,
            testCaseId: record.testCaseId,
            status: record.status,
            reason: record.reason,
            assigneeId: record.assigneeId,
            createdById: record.createdById,
            slaDueAt: record.slaDueAt.toISOString(),
            createdAt: record.createdAt.toISOString(),
            updatedAt,
            closedAt: record.closedAt?.toISOString() ?? null,
            closingNote: record.closingNote,
          },
        });
      },
    });
  };
}
