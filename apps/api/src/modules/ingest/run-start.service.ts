import { type PrismaClient, type RunStartLocks, type TenantTransaction, withRunStartLocks } from "@testpulse/db";
import { checkLimit, ExpectedTestCountSchema, type StartRunBody } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";
import type { ApiKeyRequestContext } from "../../plugins/api-key-auth";

export class RunStartService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly now: () => Date,
  ) {}

  async start(ctx: ApiKeyRequestContext, body: StartRunBody) {
    const started = await withRunStartLocks(this.prisma, ctx, body.externalRunId, async (tx, locks) => {
      const { org, projectSlug, existing } = locks;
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
      if (!key) throw new ApiError(401, "Missing or invalid API key.", "INVALID_API_KEY");

      if (existing) {
        await joinShard(tx, ctx.projectId, existing, body, now);
        return { run: existing, created: false, orgSlug: org.slug, projectSlug } as const;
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
      return { run, created: true, orgSlug: org.slug, projectSlug } as const;
    });
    if (!started) throw new ApiError(401, "Missing or invalid API key.", "INVALID_API_KEY");
    return started;
  }
}

function shardData(projectId: string, runId: string, body: StartRunBody) {
  return { projectId, runId, shardIndex: body.shardIndex, expectedTestCount: body.expectedTestCount ?? null };
}

async function joinShard(
  tx: TenantTransaction,
  projectId: string,
  run: NonNullable<RunStartLocks["existing"]>,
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

async function claimMonthlyRun(tx: TenantTransaction, org: RunStartLocks["org"], now: Date): Promise<void> {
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
