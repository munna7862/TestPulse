import type { PrismaClient } from "@testpulse/db";
import {
  ProjectLabelsQuerySchema,
  ProjectLabelsResponseSchema,
  ProjectParamsSchema,
  ProjectTestCaseParamsSchema,
  SetTestCaseLabelsBodySchema,
  TestCaseLabelsResponseSchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { projectIdOf, tenantContextOf } from "../../plugins/tenant-context";
import { listProjectLabels, setTestCaseLabels } from "./labels.service";

export function labelRoutes(db: PrismaClient): FastifyPluginAsyncZod {
  return async (app) => {
    app.put("/api/v1/projects/:projectId/test-cases/:testCaseId/labels", {
      schema: {
        params: ProjectTestCaseParamsSchema,
        body: SetTestCaseLabelsBodySchema,
        response: { 200: TestCaseLabelsResponseSchema },
      },
      handler: async (request) => {
        const ctx = tenantContextOf(request);
        const labels = await setTestCaseLabels(
          db,
          { orgId: ctx.orgId, projectId: projectIdOf(ctx), userId: ctx.userId },
          request.params.testCaseId,
          request.body.labels,
        );
        return { success: true as const, data: { labels } };
      },
    });

    app.get("/api/v1/projects/:projectId/labels", {
      schema: {
        params: ProjectParamsSchema,
        querystring: ProjectLabelsQuerySchema,
        response: { 200: ProjectLabelsResponseSchema },
      },
      handler: async (request) => {
        const ctx = tenantContextOf(request);
        const data = await listProjectLabels(db, { orgId: ctx.orgId, projectId: projectIdOf(ctx) }, request.query.q);
        return { success: true as const, data };
      },
    });
  };
}
