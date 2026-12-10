import { createTenantDb, type PrismaClient, type ResultStatus, type TenantDb } from "@testpulse/db";
import {
  ProjectRunParamsSchema,
  ProjectRunLookupQuerySchema,
  ProjectRunResponseSchema,
  ProjectRunResultParamsSchema,
  RunResultCursorSchema,
  RunResultListQuerySchema,
  RunResultListResponseSchema,
  RunResultResponseSchema,
  type RunResultListQuery,
} from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { ApiError } from "../../lib/api-error";
import { decodePageCursor, encodePageCursor, invalidCursor } from "../../lib/page-cursor";
import { tenantContextOf } from "../../plugins/tenant-context";
import { runSummary, runSummaryFields } from "./run-summary";

const resultFields = {
  id: true,
  runId: true,
  testCaseId: true,
  status: true,
  retryCount: true,
  durationMs: true,
  shardIndex: true,
  createdAt: true,
  testCase: {
    select: {
      title: true,
      titlePath: true,
      isQuarantined: true,
      flakyState: true,
      runnerProject: true,
      suite: { select: { filePath: true } },
    },
  },
} as const;

async function requireRun(tenant: TenantDb, id: string) {
  const run = await tenant.testRun.findFirst({ where: { id }, select: runSummaryFields });
  if (run) return run;
  const runNumber = /^[1-9]\d{0,9}$/u.test(id) ? Number(id) : undefined;
  if (runNumber && runNumber <= 2_147_483_647) return await requireRunNumber(tenant, runNumber);
  throw new ApiError(404, "Run not found.", "RUN_NOT_FOUND");
}

async function requireRunNumber(tenant: TenantDb, runNumber: number) {
  const run = await tenant.testRun.findFirst({ where: { runNumber }, select: runSummaryFields });
  if (!run) throw new ApiError(404, "Run not found.", "RUN_NOT_FOUND");
  return run;
}

function groupFor(status: ResultStatus) {
  return status === "FAILED" ? "failed" : "other";
}

function queryResults(
  tenant: Pick<TenantDb, "testResult">,
  runId: string,
  status: ResultStatus | { not: ResultStatus },
  take: number,
  cursor?: { createdAt: string; id: string },
) {
  return tenant.testResult.findMany({
    where: {
      runId,
      status,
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
    take,
    select: resultFields,
  });
}

type ResultRow = Awaited<ReturnType<typeof queryResults>>[number];

function resultItem({ createdAt, testCase: { suite, ...testCase }, ...result }: ResultRow) {
  return { ...result, ...testCase, filePath: suite.filePath, createdAt: createdAt.toISOString() };
}

async function listResults(tenant: TenantDb, runId: string, query: RunResultListQuery) {
  const cursor = query.cursor ? decodePageCursor(query.cursor, RunResultCursorSchema) : undefined;
  const take = query.limit + 1;
  if (query.status) {
    if (cursor && cursor.group !== groupFor(query.status)) throw invalidCursor();
    return await queryResults(tenant, runId, query.status, take, cursor);
  }
  const others = { not: "FAILED" as const };
  if (cursor?.group === "other") return await queryResults(tenant, runId, others, take, cursor);

  // Read both groups from one snapshot because results can change status during ingestion.
  return await tenant.$transaction(
    async (tx) => {
      const failed = await queryResults(tx, runId, "FAILED", take, cursor);
      const remaining = take - failed.length;
      return remaining > 0 ? failed.concat(await queryResults(tx, runId, others, remaining)) : failed;
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export function runDetailRoutes(db: PrismaClient): FastifyPluginAsyncZod {
  return async (app) => {
    app.get("/api/v1/projects/:projectId/runs/:runId", {
      schema: {
        params: ProjectRunParamsSchema,
        querystring: ProjectRunLookupQuerySchema,
        response: { 200: ProjectRunResponseSchema },
      },
      handler: async (request) => {
        const tenant = createTenantDb(db, tenantContextOf(request));
        const run =
          request.query.runNumber === undefined
            ? await requireRun(tenant, request.params.runId)
            : await requireRunNumber(tenant, request.query.runNumber);
        return { success: true as const, data: runSummary(run) };
      },
    });

    app.get("/api/v1/projects/:projectId/runs/:runId/results", {
      attachValidation: true,
      schema: {
        params: ProjectRunParamsSchema,
        querystring: RunResultListQuerySchema,
        response: { 200: RunResultListResponseSchema },
      },
      handler: async (request) => {
        if (request.validationError && !ProjectRunParamsSchema.safeParse(request.params).success)
          throw request.validationError;
        const tenant = createTenantDb(db, tenantContextOf(request));
        const run = await requireRun(tenant, request.params.runId);
        if (request.validationError) throw request.validationError;
        const rows = await listResults(tenant, run.id, request.query);
        const data = rows.slice(0, request.query.limit).map(resultItem);
        const last = rows.length > request.query.limit ? data.at(-1) : undefined;
        const cursor = last
          ? encodePageCursor({ id: last.id, createdAt: last.createdAt, group: groupFor(last.status) })
          : null;
        return { success: true as const, data, meta: { cursor, limit: request.query.limit } };
      },
    });

    app.get("/api/v1/projects/:projectId/runs/:runId/results/:resultId", {
      schema: { params: ProjectRunResultParamsSchema, response: { 200: RunResultResponseSchema } },
      handler: async (request) => {
        const tenant = createTenantDb(db, tenantContextOf(request));
        const run = await requireRun(tenant, request.params.runId);
        const result = await tenant.testResult.findFirst({
          where: { runId: run.id, id: request.params.resultId },
          select: { ...resultFields, errorMessage: true, stackTrace: true },
        });
        if (!result) throw new ApiError(404, "Result not found.", "NOT_FOUND");
        const { errorMessage, stackTrace, ...row } = result;
        return { success: true as const, data: { ...resultItem(row), errorMessage, stackTrace } };
      },
    });
  };
}
