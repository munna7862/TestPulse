import type { PrismaClient } from "./client";
import type { Organization, TestRun } from "./generated/prisma/client";
import { createTenantDb, type TenantTransaction } from "./tenant-client";
import type { TenantContext } from "./tenant-scope";

export interface RunStartLocks {
  org: Pick<Organization, "slug" | "planTier" | "runQuotaMonth" | "runQuotaCount">;
  projectSlug: string;
  existing: Pick<TestRun, "id" | "runNumber" | "status" | "shardTotal" | "expectedTestCount"> | undefined;
}

/** Locks in org → project → run order. All reads and writes use the same tenant transaction. */
export async function withRunStartLocks<T>(
  base: PrismaClient,
  ctx: TenantContext & { projectId: string },
  externalRunId: string,
  operation: (tx: TenantTransaction, locks: RunStartLocks) => Promise<T>,
): Promise<T | undefined> {
  return await createTenantDb(base, ctx).$transaction(async (tx) => {
    const [org] = await tx.$queryRaw<RunStartLocks["org"][]>`
      SELECT "slug", "planTier", "runQuotaMonth", "runQuotaCount"
      FROM "Organization" WHERE "id" = ${ctx.orgId} AND "deletedAt" IS NULL FOR UPDATE
    `;
    if (!org) return undefined;

    const [project] = await tx.$queryRaw<Array<{ slug: string }>>`
      SELECT "slug" FROM "Project"
      WHERE "id" = ${ctx.projectId} AND "orgId" = ${ctx.orgId} AND "deletedAt" IS NULL FOR UPDATE
    `;
    if (!project) return undefined;

    const [existing] = await tx.$queryRaw<Array<NonNullable<RunStartLocks["existing"]>>>`
      SELECT "id", "runNumber", "status", "shardTotal", "expectedTestCount"
      FROM "TestRun" WHERE "projectId" = ${ctx.projectId} AND "externalRunId" = ${externalRunId} FOR UPDATE
    `;
    return await operation(tx, { org, projectSlug: project.slug, existing });
  });
}
