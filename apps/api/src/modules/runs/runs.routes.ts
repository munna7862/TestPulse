import { createTenantDb, type PrismaClient } from "@testpulse/db";
import {
  ProjectParamsSchema,
  ProjectRunListCursorSchema,
  ProjectRunListQuerySchema,
  ProjectRunListResponseSchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { ApiError } from "../../lib/api-error";
import { tenantContextOf } from "../../plugins/tenant-context";

function decodeCursor(cursor: string) {
  try {
    const bytes = Buffer.from(cursor, "base64url");
    if (bytes.toString("base64url") !== cursor) throw new Error("Noncanonical cursor encoding");
    const parsed = ProjectRunListCursorSchema.parse(JSON.parse(bytes.toString("utf8")));
    return { id: parsed.id, createdAt: new Date(parsed.createdAt) };
  } catch {
    throw new ApiError(400, "The pagination cursor is invalid.", "VALIDATION_ERROR");
  }
}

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
        const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;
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
                  OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }],
                }
              : {}),
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: query.limit + 1,
          select: {
            id: true,
            projectId: true,
            runNumber: true,
            branch: true,
            commitSha: true,
            status: true,
            ciProvider: true,
            createdAt: true,
            startedAt: true,
            finishedAt: true,
            lastActivityAt: true,
            durationMs: true,
            expectedTestCount: true,
            shardTotal: true,
            shardsCompleted: true,
            totalCount: true,
            passedCount: true,
            failedCount: true,
            skippedCount: true,
            flakyCount: true,
            quarantinedFailedCount: true,
          },
        });
        const data = rows
          .slice(0, query.limit)
          .map(
            ({
              createdAt,
              startedAt,
              finishedAt,
              lastActivityAt,
              totalCount,
              passedCount,
              failedCount,
              skippedCount,
              flakyCount,
              quarantinedFailedCount,
              ...row
            }) => ({
              ...row,
              createdAt: createdAt.toISOString(),
              startedAt: startedAt.toISOString(),
              finishedAt: finishedAt?.toISOString() ?? null,
              lastActivityAt: lastActivityAt.toISOString(),
              counters: {
                total: totalCount,
                passed: passedCount,
                failed: failedCount,
                skipped: skippedCount,
                flaky: flakyCount,
                quarantinedFailed: quarantinedFailedCount,
              },
            }),
          );
        const last = rows.length > query.limit ? data.at(-1) : undefined;
        const nextCursor = last
          ? Buffer.from(JSON.stringify({ createdAt: last.createdAt, id: last.id })).toString("base64url")
          : null;
        return { success: true as const, data, meta: { cursor: nextCursor, limit: query.limit } };
      },
    });
  };
}
