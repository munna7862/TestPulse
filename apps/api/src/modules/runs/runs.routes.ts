import { createTenantDb, type PrismaClient } from "@testpulse/db";
import {
  ProjectParamsSchema,
  ProjectRunListCursorSchema,
  ProjectRunListQuerySchema,
  ProjectRunListResponseSchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { decodePageCursor, encodePageCursor } from "../../lib/page-cursor";
import { tenantContextOf } from "../../plugins/tenant-context";
import { runSummary, runSummaryFields } from "./run-summary";

export function runRoutes(db: PrismaClient): FastifyPluginAsyncZod {
  return async (app) => {
    app.get("/api/v1/projects/:projectId/runs", {
      schema: {
        params: ProjectParamsSchema,
        querystring: ProjectRunListQuerySchema,
        response: { 200: ProjectRunListResponseSchema },
      },
      handler: async (request) => {
        const query = request.query;
        const cursor = query.cursor ? decodePageCursor(query.cursor, ProjectRunListCursorSchema) : undefined;
        const rows = await createTenantDb(db, tenantContextOf(request)).testRun.findMany({
          where: {
            ...(query.status ? { status: query.status } : {}),
            ...(query.branch ? { branch: query.branch } : {}),
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
            ...(cursor
              ? {
                  OR: [
                    { createdAt: { lt: new Date(cursor.createdAt) } },
                    { createdAt: new Date(cursor.createdAt), id: { lt: cursor.id } },
                  ],
                }
              : {}),
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: query.limit + 1,
          select: runSummaryFields,
        });
        const data = rows.slice(0, query.limit).map(runSummary);
        const last = rows.length > query.limit ? data.at(-1) : undefined;
        const nextCursor = last ? encodePageCursor({ createdAt: last.createdAt, id: last.id }) : null;
        return { success: true as const, data, meta: { cursor: nextCursor, limit: query.limit } };
      },
    });
  };
}
