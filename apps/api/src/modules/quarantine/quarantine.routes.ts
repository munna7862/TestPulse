import type { PrismaClient } from "@testpulse/db";
import {
  CreateQuarantineBodySchema,
  OpenQuarantineResponseSchema,
  ProjectTestCaseParamsSchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { projectIdOf, tenantContextOf } from "../../plugins/tenant-context";
import type { RealtimePublisher } from "../../realtime/publisher";
import { openQuarantine } from "./open-quarantine.service";

export function quarantineRoutes(
  db: PrismaClient,
  publisher?: Partial<Pick<RealtimePublisher, "emitQuarantineChange">>,
): FastifyPluginAsyncZod {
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

        // An outage must not change the result of an already committed action or hold up the response.
        void publisher
          ?.emitQuarantineChange?.({
            orgId,
            projectId,
            occurredAt: createdAt,
            payload: {
              quarantineId: record.id,
              testCaseId: record.testCaseId,
              status: record.status,
              ...(record.assigneeId === null ? {} : { assigneeId: record.assigneeId }),
            },
          })
          .catch(() => {
            request.log.warn({ projectId, quarantineId: record.id }, "quarantine realtime delivery failed");
          });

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
  };
}
