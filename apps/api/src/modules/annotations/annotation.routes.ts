import type { PrismaClient } from "@testpulse/db";
import {
  AnnotationListQuerySchema,
  AnnotationListResponseSchema,
  ProjectTestCaseParamsSchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { projectIdOf, tenantContextOf } from "../../plugins/tenant-context";
import { listAnnotations } from "./annotation-list.service";

export function annotationRoutes(db: PrismaClient): FastifyPluginAsyncZod {
  return async (app) => {
    app.get("/api/v1/projects/:projectId/test-cases/:testCaseId/annotations", {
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
  };
}
