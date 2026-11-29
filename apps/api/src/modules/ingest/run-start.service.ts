import { createTenantDb, type Organization, type PrismaClient, type TenantDb, type TestRun } from "@testpulse/db";
import { checkLimit, ExpectedTestCountSchema, type StartRunBody } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";
import type { ApiKeyRequestContext } from "../../plugins/api-key-auth";

type LockedOrg = Pick<Organization, "slug" | "planTier" | "runQuotaMonth" | "runQuotaCount">;
type LockedRun = Pick<TestRun, "id" | "runNumber" | "status" | "shardTotal" | "expectedTestCount">;
type StartTransaction = Omit<TenantDb, "$extends" | "$disconnect" | "$connect" | "$transaction" | "$on">;

export class RunStartService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly now: () => Date,
  ) {}

  async start(ctx: ApiKeyRequestContext, body: StartRunBody) {
    return await createTenantDb(this.prisma, ctx).$transaction(async (tx) => {
      // Lock in org -> project -> run order. The org lock also serializes quota claims across sibling projects.
      const [org] = await tx.$queryRaw<LockedOrg[]>`
        SELECT "slug", "planTier", "runQuotaMonth", "runQuotaCount"
        FROM "Organization" WHERE "id" = ${ctx.orgId} AND "deletedAt" IS NULL FOR UPDATE
      `;
      if (!org) throw new ApiError(401, "Missing or invalid API key.", "INVALID_API_KEY");

      const [project] = await tx.$queryRaw<Array<{ slug: string }>>`
        SELECT "slug" FROM "Project"
        WHERE "id" = ${ctx.projectId} AND "orgId" = ${ctx.orgId} AND "deletedAt" IS NULL FOR UPDATE
      `;
      const now = this.now();
      const key = await tx.apiKey.findFirst({
        where: {
          id: ctx.apiKeyId,
          orgId: ctx.orgId,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        select: { id: true },
      });
      if (!project || !key) throw new ApiError(401, "Missing or invalid API key.", "INVALID_API_KEY");

      const [existing] = await tx.$queryRaw<LockedRun[]>`
        SELECT "id", "runNumber", "status", "shardTotal", "expectedTestCount"
        FROM "TestRun" WHERE "projectId" = ${ctx.projectId} AND "externalRunId" = ${body.externalRunId} FOR UPDATE
      `;
      if (existing) {
        await joinShard(tx, ctx.projectId, existing, body, now);
        return { run: existing, created: false, orgSlug: org.slug, projectSlug: project.slug } as const;
      }

      await claimMonthlyRun(tx, org, now);
      const [numbered] = await tx.project.updateManyAndReturn({
        where: { id: ctx.projectId, deletedAt: null },
        data: { runCounter: { increment: 1 } },
        select: { runCounter: true },
      });
      if (!numbered) throw new Error("Locked project could not allocate a run number");
      const run = await tx.testRun.create({
        data: {
          projectId: ctx.projectId,
          runNumber: numbered.runCounter,
          externalRunId: body.externalRunId,
          branch: body.branch,
          commitSha: body.commitSha,
          ciProvider: body.ciProvider,
          ciJobUrl: body.ciJobUrl ?? null,
          environment: body.environment ?? null,
          shardTotal: body.shardTotal,
          expectedTestCount: body.expectedTestCount ?? null,
          runner: body.runner.name,
          runnerVersion: body.runner.version ?? null,
          reporterVersion: body.reporterVersion,
          startedAt: new Date(body.startedAt),
          lastActivityAt: now,
          createdAt: now,
        },
      });
      await tx.testRunShard.create({ data: shardData(ctx.projectId, run.id, body) });
      return { run, created: true, orgSlug: org.slug, projectSlug: project.slug } as const;
    });
  }
}

function shardData(projectId: string, runId: string, body: StartRunBody) {
  return { projectId, runId, shardIndex: body.shardIndex, expectedTestCount: body.expectedTestCount ?? null };
}

async function joinShard(
  tx: StartTransaction,
  projectId: string,
  run: LockedRun,
  body: StartRunBody,
  now: Date,
): Promise<void> {
  if (run.status !== "RUNNING") throw new ApiError(409, "This run is already final.", "RUN_COMPLETED");
  if (run.shardTotal !== body.shardTotal) {
    throw new ApiError(409, "The shard total does not match the existing run.", "SHARD_MISMATCH");
  }
  const added = await tx.testRunShard.createMany({ data: shardData(projectId, run.id, body), skipDuplicates: true });
  if (added.count === 0) return;

  const { _sum } = await tx.testRunShard.aggregate({
    where: { runId: run.id },
    _sum: { expectedTestCount: true },
  });
  const expectedTestCount = _sum.expectedTestCount ?? run.expectedTestCount;
  if (expectedTestCount !== null && !ExpectedTestCountSchema.safeParse(expectedTestCount).success) {
    throw new ApiError(400, "The run's expected test count is too large.", "VALIDATION_ERROR");
  }
  const updated = await tx.testRun.updateMany({
    where: { id: run.id, status: "RUNNING" },
    data: { expectedTestCount, lastActivityAt: now },
  });
  if (updated.count !== 1) throw new ApiError(409, "This run is already final.", "RUN_COMPLETED");
}

async function claimMonthlyRun(tx: StartTransaction, org: LockedOrg, now: Date): Promise<void> {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const period = new Date(Date.UTC(year, month, 1));
  const current = org.runQuotaMonth?.getTime() === period.getTime() ? org.runQuotaCount : 0;
  if (!checkLimit(org.planTier, "runsPerMonth", current).allowed) {
    throw new ApiError(429, "The monthly run quota is exhausted.", "QUOTA_EXCEEDED", {
      resetsAt: new Date(Date.UTC(year, month + 1, 1)).toISOString(),
    });
  }

  const updated = await tx.organization.updateMany({
    where: { runQuotaMonth: org.runQuotaMonth, runQuotaCount: org.runQuotaCount, deletedAt: null },
    data: { runQuotaMonth: period, runQuotaCount: current + 1 },
  });
  if (updated.count !== 1) throw new Error("Run quota changed while locked");
}
