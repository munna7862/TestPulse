import type { PrismaClient } from "@testpulse/db";
import {
  AnnotationListQuerySchema,
  AnnotationListResponseSchema,
  AnnotationBodySchema,
  AnnotationWriteResponseSchema,
  ProjectAnnotationParamsSchema,
  ProjectTestCaseParamsSchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { projectIdOf, tenantContextOf } from "../../plugins/tenant-context";
import type { RealtimePublisher } from "../../realtime/publisher";
import { createAnnotation } from "./annotation-create.service";
import { listAnnotations } from "./annotation-list.service";
import { modifyAnnotation } from "./annotation-modify.service";

type AnnotationPublisher = Partial<Pick<RealtimePublisher, "emitAnnotationCreated">>;
const path = "/api/v1/projects/:projectId/test-cases/:testCaseId/annotations";

export function annotationRoutes(db: PrismaClient, publisher?: AnnotationPublisher): FastifyPluginAsyncZod {
  return async (app) => {
    app.get(path, {
      schema: {
        params: ProjectTestCaseParamsSchema,
        querystring: AnnotationListQuerySchema,
        response: { 200: AnnotationListResponseSchema },
      },
      handler: async (request, reply) => {
        const ctx = tenantContextOf(request);
        const { orgId, userId } = ctx;
        const projectId = projectIdOf(ctx);
        const page = await listAnnotations(db, { orgId, userId, projectId }, request.params.testCaseId, request.query);
        return reply.header("Cache-Control", "private, no-store").send(page);
      },
    });

    app.post(path, {
      schema: {
        params: ProjectTestCaseParamsSchema,
        body: AnnotationBodySchema,
        response: { 201: AnnotationWriteResponseSchema },
      },
      handler: async (request, reply) => {
        const ctx = tenantContextOf(request);
        const { orgId, userId } = ctx;
        const projectId = projectIdOf(ctx);
        const { testCaseId } = request.params;
        const { record, authorName } = await createAnnotation(
          db,
          { orgId, userId, projectId },
          testCaseId,
          request.body,
        );
        const createdAt = record.createdAt.toISOString();
        // A realtime outage must not fail or delay an already committed request.
        void publisher
          ?.emitAnnotationCreated?.({
            orgId,
            projectId,
            occurredAt: createdAt,
            payload: { annotationId: record.id, testCaseId, authorId: userId },
          })
          .catch(() => {
            request.log.warn({ annotationId: record.id }, "annotation realtime delivery failed");
          });

        return reply
          .code(201)
          .header("Cache-Control", "private, no-store")
          .send({
            success: true,
            data: {
              id: record.id,
              projectId,
              testCaseId,
              body: record.body,
              authorName,
              authoredByRequester: true,
              createdAt,
              editedAt: null,
            },
          });
      },
    });

    app.patch(`${path}/:annotationId`, {
      schema: {
        params: ProjectAnnotationParamsSchema,
        body: AnnotationBodySchema,
        response: { 200: AnnotationWriteResponseSchema },
      },
      handler: async (request, reply) => {
        const ctx = tenantContextOf(request);
        const { orgId, userId } = ctx;
        const projectId = projectIdOf(ctx);
        const { testCaseId, annotationId } = request.params;
        const { createdAt, changedAt, authorName } = await modifyAnnotation(
          db,
          { orgId, userId, projectId },
          { testCaseId, annotationId },
          { kind: "edit", body: request.body.body },
        );
        return reply.header("Cache-Control", "private, no-store").send({
          success: true,
          data: {
            id: annotationId,
            projectId,
            testCaseId,
            body: request.body.body,
            authorName,
            authoredByRequester: true,
            createdAt: createdAt.toISOString(),
            editedAt: changedAt.toISOString(),
          },
        });
      },
    });

    app.delete(`${path}/:annotationId`, {
      schema: { params: ProjectAnnotationParamsSchema },
      handler: async (request, reply) => {
        const ctx = tenantContextOf(request);
        const { orgId, userId } = ctx;
        await modifyAnnotation(db, { orgId, userId, projectId: projectIdOf(ctx) }, request.params, { kind: "delete" });
        return reply.code(204).header("Cache-Control", "private, no-store").send();
      },
    });
  };
}
