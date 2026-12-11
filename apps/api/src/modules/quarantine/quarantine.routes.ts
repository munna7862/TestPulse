import type { PrismaClient } from "@testpulse/db";
import {
  ChangeQuarantineBodySchema,
  ChangeQuarantineResponseSchema,
  CreateQuarantineBodySchema,
  OpenQuarantineResponseSchema,
  ProjectQuarantineListParamsSchema,
  ProjectQuarantineParamsSchema,
  ProjectTestCaseParamsSchema,
  QuarantineDetailQuerySchema,
  QuarantineDetailResponseSchema,
  QuarantineListQuerySchema,
  QuarantineListResponseSchema,
  type QuarantineChangeInput,
  type QuarantineStatus,
} from "@testpulse/shared";
import type { FastifyBaseLogger } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { projectIdOf, tenantContextOf } from "../../plugins/tenant-context";
import type { RealtimePublisher } from "../../realtime/publisher";
import { changeQuarantine } from "./change-quarantine.service";
import { openQuarantine } from "./open-quarantine.service";
import { readQuarantineDetail } from "./quarantine-detail.service";
import { listQuarantines } from "./quarantine-list.service";

type QuarantinePublisher = Partial<Pick<RealtimePublisher, "emitQuarantineChange">>;

function publishCommittedChange(
  publisher: QuarantinePublisher | undefined,
  log: FastifyBaseLogger,
  scope: Pick<QuarantineChangeInput, "orgId" | "projectId" | "occurredAt">,
  record: { id: string; testCaseId: string; status: QuarantineStatus; assigneeId: string | null },
) {
  // A delivery failure must not affect the response to an already committed change.
  void publisher
    ?.emitQuarantineChange?.({
      ...scope,
      payload: {
        quarantineId: record.id,
        testCaseId: record.testCaseId,
        status: record.status,
        ...(record.assigneeId === null ? {} : { assigneeId: record.assigneeId }),
      },
    })
    .catch(() => {
      log.warn({ projectId: scope.projectId, quarantineId: record.id }, "quarantine realtime delivery failed");
    });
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
        publishCommittedChange(publisher, request.log, { orgId, projectId, occurredAt: createdAt }, record);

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
          publishCommittedChange(publisher, request.log, { orgId, projectId, occurredAt: updatedAt }, record);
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
