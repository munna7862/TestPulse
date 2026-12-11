import { createTenantDb, type PrismaClient } from "@testpulse/db";
import {
  FlakyReasonsSchema,
  ProjectTestCaseParamsSchema,
  TestCaseDetailResponseSchema,
  TestCaseHistoryQuerySchema,
  TestCaseHistoryResponseSchema,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { ApiError } from "../../lib/api-error";
import { tenantContextOf } from "../../plugins/tenant-context";

const newestFirst = [{ createdAt: "desc" }, { id: "desc" }] as const;
const missing = () => new ApiError(404, "Test case not found.", "NOT_FOUND");

export function testCaseHistoryRoutes(db: PrismaClient): FastifyPluginAsyncZod {
  return async (app) => {
    app.get("/api/v1/projects/:projectId/test-cases/:testCaseId", {
      schema: { params: ProjectTestCaseParamsSchema, response: { 200: TestCaseDetailResponseSchema } },
      handler: async (request) => {
        const tenant = createTenantDb(db, tenantContextOf(request));
        const id = request.params.testCaseId;
        const data = await tenant.$transaction(
          async (tx) => {
            const testCase = await tx.testCase.findFirst({
              where: { id },
              select: {
                id: true,
                projectId: true,
                title: true,
                titlePath: true,
                runnerProject: true,
                suite: { select: { name: true, filePath: true } },
                tags: true,
                labels: true,
                lastStatus: true,
                lastSeenAt: true,
                flakyState: true,
                flakyScore: true,
                lastFlakyAt: true,
                flakyReasons: true,
                isQuarantined: true,
              },
            });
            if (!testCase) throw missing();
            const failed = await tx.testResult.findFirst({
              where: { testCaseId: id, status: "FAILED" },
              orderBy: [...newestFirst],
              select: { id: true, runId: true },
            });
            const quarantineFields = { id: true, status: true } as const;
            const openQuarantine = await tx.quarantineRecord.findFirst({
              where: { testCaseId: id, status: { in: ["ACTIVE", "INVESTIGATING"] } },
              select: quarantineFields,
            });
            const quarantine =
              openQuarantine ??
              (await tx.quarantineRecord.findFirst({
                where: { testCaseId: id, status: { in: ["RESOLVED", "DISMISSED"] } },
                orderBy: [...newestFirst],
                select: quarantineFields,
              }));
            return {
              ...testCase,
              quarantine,
              lastSeenAt: testCase.lastSeenAt.toISOString(),
              lastFlakyAt: testCase.lastFlakyAt?.toISOString() ?? null,
              flakyReasons: FlakyReasonsSchema.nullable().parse(testCase.flakyReasons),
              latestFailure: failed && { runId: failed.runId, resultId: failed.id },
            };
          },
          { isolationLevel: "RepeatableRead" },
        );
        return { success: true as const, data };
      },
    });

    app.get("/api/v1/projects/:projectId/test-cases/:testCaseId/history", {
      schema: {
        params: ProjectTestCaseParamsSchema,
        querystring: TestCaseHistoryQuerySchema,
        response: { 200: TestCaseHistoryResponseSchema },
      },
      handler: async (request) => {
        const tenant = createTenantDb(db, tenantContextOf(request));
        const id = request.params.testCaseId;
        const { branch, limit } = request.query;
        const rows = await tenant.$transaction(
          async (tx) => {
            const testCase = await tx.testCase.findFirst({ where: { id }, select: { id: true } });
            if (!testCase) throw missing();
            return tx.testResult.findMany({
              where: { testCaseId: id, ...(branch === undefined ? {} : { run: { branch } }) },
              orderBy: [...newestFirst],
              take: limit,
              select: {
                id: true,
                runId: true,
                run: { select: { branch: true, runNumber: true } },
                status: true,
                retryCount: true,
                durationMs: true,
                createdAt: true,
              },
            });
          },
          { isolationLevel: "RepeatableRead" },
        );
        return {
          success: true as const,
          data: rows.map(({ run, createdAt, ...row }) => ({ ...row, ...run, createdAt: createdAt.toISOString() })),
        };
      },
    });
  };
}
