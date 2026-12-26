import type { PrismaClient } from "./client";
import type { ResultStatus, TestRun } from "./generated/prisma/client";
import { createTenantDb, type TenantDb, type TenantTransaction } from "./tenant-client";
import type { TenantContext } from "./tenant-scope";
import { uuidv7 } from "./uuid-v7";

type ProjectContext = TenantContext & { projectId: string };

export interface ResultWrite {
  testCaseId: string;
  status: ResultStatus;
  retryCount: number;
  durationMs: number;
  errorMessage: string | null;
  stackTrace: string | null;
  shardIndex: number;
  tags?: string[];
}

/** A test case seen for the first time in a result batch. */
export interface DiscoveredTestCase {
  suiteId: string;
  identifier: string;
  title: string;
  titlePath: string[];
  runnerProject: string | null;
  lastStatus: ResultStatus;
  tags: string[];
}

export interface ResultRunLocks {
  run: LockedIngestRun | undefined;
  /** Creates the cases this project has not seen yet and leaves existing ones untouched. */
  createMissingCases: (cases: DiscoveredTestCase[], seenAt: Date) => Promise<void>;
  store: (rows: ResultWrite[], receivedAt: Date) => Promise<void>;
}

type RawTransaction = Pick<TenantDb, "$executeRaw" | "$queryRaw" | "testResult">;
type LockedIngestRun = Pick<TestRun, "id" | "status" | "finishedAt" | "shardTotal" | "expectedTestCount">;

export async function withResultRunLocks<T>(
  base: PrismaClient,
  ctx: ProjectContext,
  runId: string,
  operation: (tx: TenantTransaction, locks: ResultRunLocks) => Promise<T>,
): Promise<T | undefined> {
  return await withIngestRunTransaction(base, ctx, runId, (tx, run) =>
    operation(tx, {
      run,
      createMissingCases: async (cases, seenAt) => {
        if (!run || run.status !== "RUNNING") throw new Error("Case discovery requires an active locked run");
        await insertMissingTestCases(tx, ctx.projectId, cases, seenAt);
      },
      store: async (rows, receivedAt) => {
        if (!run || run.status !== "RUNNING") throw new Error("Result storage requires an active locked run");
        await saveResultRows(tx, ctx.projectId, run.id, rows, receivedAt);
      },
    }),
  );
}

export async function withIngestRunLock<T>(
  base: PrismaClient,
  ctx: ProjectContext,
  runId: string,
  operation: (tx: TenantTransaction, run: LockedIngestRun | undefined) => Promise<T>,
): Promise<T | undefined> {
  return await withIngestRunTransaction(base, ctx, runId, operation);
}

export async function withIngestRunTransaction<T>(
  base: PrismaClient,
  ctx: ProjectContext,
  runId: string,
  operation: (tx: TenantTransaction & RawTransaction, run: LockedIngestRun | undefined) => Promise<T>,
): Promise<T | undefined> {
  return await createTenantDb(base, ctx).$transaction(async (tx) => {
    // Shared org lock keeps deletion and key revocation ordered with the write.
    const [org] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Organization" WHERE "id" = ${ctx.orgId} AND "deletedAt" IS NULL FOR SHARE
    `;
    if (!org) return undefined;
    // Serializes case discovery and metadata writes across runs in the same project.
    const [project] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Project"
      WHERE "id" = ${ctx.projectId} AND "orgId" = ${ctx.orgId} AND "deletedAt" IS NULL FOR UPDATE
    `;
    if (!project) return undefined;

    const [run] = await tx.$queryRaw<LockedIngestRun[]>`
      SELECT "id", "status", "finishedAt", "shardTotal", "expectedTestCount"
      FROM "TestRun" WHERE "projectId" = ${ctx.projectId} AND "id" = ${runId} FOR UPDATE
    `;
    return await operation(tx, run);
  });
}

async function saveResultRows(
  tx: RawTransaction,
  projectId: string,
  runId: string,
  rows: ResultWrite[],
  receivedAt: Date,
): Promise<void> {
  if (!rows.length) return;
  // One INSERT ... SELECT for the whole batch: Prisma's createMany costs more than the database work here (SC-PERF-001).
  const incoming = JSON.stringify(rows.map(({ tags: _tags, ...row }) => ({ ...row, id: uuidv7() })));
  const inserted = await tx.$queryRaw<Array<{ testCaseId: string }>>`
    INSERT INTO "TestResult" ("id", "projectId", "runId", "testCaseId", "status", "retryCount", "durationMs",
      "errorMessage", "stackTrace", "shardIndex", "createdAt")
    SELECT incoming."id", ${projectId}, ${runId}, incoming."testCaseId", incoming."status", incoming."retryCount",
      incoming."durationMs", incoming."errorMessage", incoming."stackTrace", incoming."shardIndex", ${receivedAt}
    FROM jsonb_to_recordset(${incoming}::jsonb) AS incoming(
      "id" text, "testCaseId" text, "status" "ResultStatus", "retryCount" integer, "durationMs" integer,
      "errorMessage" text, "stackTrace" text, "shardIndex" integer
    )
    ON CONFLICT DO NOTHING
    RETURNING "testCaseId"
  `;
  const batch = JSON.stringify(rows);
  const changed = await tx.$queryRaw<Array<{ testCaseId: string }>>`
    UPDATE "TestResult" AS stored SET
      "status" = incoming."status", "retryCount" = incoming."retryCount",
      "durationMs" = incoming."durationMs", "errorMessage" = incoming."errorMessage",
      "stackTrace" = incoming."stackTrace", "shardIndex" = incoming."shardIndex"
    FROM jsonb_to_recordset(${batch}::jsonb) AS incoming(
      "testCaseId" text, "status" "ResultStatus", "retryCount" integer, "durationMs" integer,
      "errorMessage" text, "stackTrace" text, "shardIndex" integer
    )
    WHERE stored."projectId" = ${projectId} AND stored."runId" = ${runId} AND stored."testCaseId" = incoming."testCaseId"
      AND (
        stored."status", stored."retryCount", stored."durationMs", stored."errorMessage", stored."stackTrace", stored."shardIndex"
      ) IS DISTINCT FROM (
        incoming."status", incoming."retryCount", incoming."durationMs", incoming."errorMessage", incoming."stackTrace", incoming."shardIndex"
      )
    RETURNING stored."testCaseId"
  `;
  const changedCases = new Set([...inserted, ...changed].map(({ testCaseId }) => testCaseId));
  const summaries = JSON.stringify(
    rows.map(({ testCaseId, status, tags }) => ({
      testCaseId,
      status,
      tags,
      advanceStatus: changedCases.has(testCaseId),
    })),
  );
  await tx.$executeRaw`
    UPDATE "TestCase" AS stored SET
      "lastStatus" = CASE WHEN incoming."advanceStatus" THEN incoming."status" ELSE stored."lastStatus" END,
      "lastSeenAt" = CASE WHEN incoming."advanceStatus" THEN ${receivedAt} ELSE stored."lastSeenAt" END,
      "updatedAt" = ${receivedAt},
      "tags" = COALESCE(incoming."tags", stored."tags")
    FROM jsonb_to_recordset(${summaries}::jsonb)
      AS incoming("testCaseId" text, "status" "ResultStatus", "tags" text[], "advanceStatus" boolean)
    WHERE stored."projectId" = ${projectId} AND stored."id" = incoming."testCaseId"
      AND (incoming."advanceStatus" OR (incoming."tags" IS NOT NULL AND stored."tags" IS DISTINCT FROM incoming."tags"))
  `;
}

async function insertMissingTestCases(
  tx: RawTransaction,
  projectId: string,
  cases: DiscoveredTestCase[],
  seenAt: Date,
): Promise<void> {
  if (!cases.length) return;
  const incoming = JSON.stringify(cases.map((testCase) => ({ ...testCase, id: uuidv7() })));
  // createdAt keeps its column default and updatedAt matches it, as Prisma's createMany did.
  await tx.$executeRaw`
    INSERT INTO "TestCase" ("id", "projectId", "suiteId", "identifier", "title", "titlePath", "runnerProject",
      "lastStatus", "lastSeenAt", "tags", "updatedAt")
    SELECT incoming."id", ${projectId}, incoming."suiteId", incoming."identifier", incoming."title",
      incoming."titlePath", incoming."runnerProject", incoming."lastStatus", ${seenAt}, incoming."tags", CURRENT_TIMESTAMP
    FROM jsonb_to_recordset(${incoming}::jsonb) AS incoming(
      "id" text, "suiteId" text, "identifier" text, "title" text, "titlePath" text[], "runnerProject" text,
      "lastStatus" "ResultStatus", "tags" text[]
    )
    ON CONFLICT DO NOTHING
  `;
}
