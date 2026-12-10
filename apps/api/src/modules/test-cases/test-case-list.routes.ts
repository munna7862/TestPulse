import { createTenantDb, type PrismaClient } from "@testpulse/db";
import {
  ProjectParamsSchema,
  TestCaseListCursorSchema,
  TestCaseListQuerySchema,
  TestCaseListResponseSchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { decodePageCursor, encodePageCursor } from "../../lib/page-cursor";
import { tenantContextOf } from "../../plugins/tenant-context";

function literalLike(value: string): string {
  // Prisma's contains uses LIKE/ILIKE. Preserve literal punctuation in test titles.
  return value.replace(/[\\%_]/gu, "\\$&");
}

export function testCaseListRoutes(db: PrismaClient): FastifyPluginAsyncZod {
  return async (app) => {
    app.get("/api/v1/projects/:projectId/test-cases", {
      schema: {
        params: ProjectParamsSchema,
        querystring: TestCaseListQuerySchema,
        response: { 200: TestCaseListResponseSchema },
      },
      handler: async (request) => {
        const { q, status, flakyState, quarantined, label, suite, limit, cursor } = request.query;
        const after = cursor ? decodePageCursor(cursor, TestCaseListCursorSchema) : undefined;
        const rows = await createTenantDb(db, tenantContextOf(request)).testCase.findMany({
          where: {
            ...(q ? { title: { contains: literalLike(q), mode: "insensitive" } } : {}),
            ...(status ? { lastStatus: status } : {}),
            ...(flakyState ? { flakyState } : {}),
            ...(quarantined === undefined ? {} : { isQuarantined: quarantined }),
            ...(label ? { labels: { has: label } } : {}),
            ...(suite ? { suiteId: suite } : {}),
            ...(after ? { id: { gt: after.id } } : {}),
          },
          orderBy: { id: "asc" },
          take: limit + 1,
          select: {
            id: true,
            projectId: true,
            title: true,
            titlePath: true,
            runnerProject: true,
            suite: { select: { id: true, name: true, filePath: true } },
            tags: true,
            labels: true,
            lastStatus: true,
            lastSeenAt: true,
            flakyState: true,
            flakyScore: true,
            isQuarantined: true,
          },
        });
        const data = rows
          .slice(0, limit)
          .map(({ lastSeenAt, ...row }) => ({ ...row, lastSeenAt: lastSeenAt.toISOString() }));
        const last = rows.length > limit ? data.at(-1) : undefined;
        return {
          success: true as const,
          data,
          meta: { cursor: last ? encodePageCursor({ id: last.id }) : null, limit },
        };
      },
    });
  };
}
