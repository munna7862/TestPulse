import { type PrismaClient, type TenantTransaction, withIngestRunLock } from "@testpulse/db";
import type { CompleteRunBody, CompleteRunResponse } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";
import type { ApiKeyRequestContext } from "../../plugins/api-key-auth";
import { assertIngestKeyActive } from "./ingest-key";
import { countResults, runCounterColumns } from "./run-counters";

type FinalStatus = Exclude<CompleteRunResponse["runStatus"], "RUNNING">;

function isReporterFinalStatus(status: string): status is FinalStatus {
  return status === "PASSED" || status === "FAILED" || status === "CANCELLED";
}

async function finalizeRun(tx: TenantTransaction, runId: string, shardsCompleted: number, finishedAt: Date, now: Date) {
  const run = await tx.testRun.findFirstOrThrow({
    where: { id: runId },
    select: { startedAt: true, branch: true, runNumber: true },
  });
  const counters = await countResults(tx, runId);
  const interrupted = await tx.testRunShard.findFirst({
    where: { runId, outcome: "interrupted" },
    select: { runId: true },
  });
  const status: FinalStatus = interrupted ? "CANCELLED" : counters.failed > 0 ? "FAILED" : "PASSED";
  const previous =
    status === "PASSED"
      ? await tx.testRun.findFirst({
          where: { branch: run.branch, runNumber: { lt: run.runNumber }, status: { not: "RUNNING" } },
          orderBy: { runNumber: "desc" },
          select: { status: true },
        })
      : null;
  const completionDomainEvent = status === "FAILED" ? "FAILED" : previous?.status === "FAILED" ? "RECOVERED" : null;
  const durationMs = Math.min(2_147_483_647, Math.max(0, finishedAt.getTime() - run.startedAt.getTime()));
  await tx.testRun.updateMany({
    where: { id: runId },
    data: {
      status,
      durationMs,
      finishedAt,
      shardsCompleted,
      lastActivityAt: now,
      completionDispatchPending: true,
      flakyAnalysisPending: status === "PASSED" || status === "FAILED",
      completionDomainEvent,
      ...runCounterColumns(counters),
    },
  });
  return {
    runId,
    status,
    durationMs,
    counters,
  };
}

export async function completeRun(
  prisma: PrismaClient,
  ctx: ApiKeyRequestContext,
  runId: string,
  body: CompleteRunBody,
  clock: () => Date,
) {
  const completed = await withIngestRunLock(prisma, ctx, runId, async (tx, run) => {
    const now = clock();
    await assertIngestKeyActive(tx, ctx, now);
    if (!run) throw new ApiError(404, "Run not found.", "RUN_NOT_FOUND");
    const { shardTotal } = run;
    if (body.shardIndex > shardTotal) {
      throw new ApiError(400, "The shard index exceeds the run's shard total.", "VALIDATION_ERROR");
    }
    const key = { runId, shardIndex: body.shardIndex };
    const shard = await tx.testRunShard.findFirst({ where: key, select: { completionOrdinal: true } });
    const recorded = shard?.completionOrdinal;
    if (typeof recorded === "number") {
      const runStatus = recorded === shardTotal && isReporterFinalStatus(run.status) ? run.status : "RUNNING";
      return { response: { runStatus, shardsCompleted: recorded, shardTotal }, event: null } satisfies {
        response: CompleteRunResponse;
        event: null;
      };
    }
    if (run.status !== "RUNNING") throw new ApiError(409, "This run is already final.", "RUN_COMPLETED");

    const totals = await tx.testRunShard.aggregate({
      where: { runId },
      _count: { outcome: true },
      _max: { finishedAt: true },
    });
    const shardsCompleted = totals._count.outcome + 1;
    const finishedAt = new Date(body.finishedAt);
    const data = { outcome: body.outcome, finishedAt, completionOrdinal: shardsCompleted };
    if (shard) await tx.testRunShard.updateMany({ where: key, data });
    else await tx.testRunShard.create({ data: { ...key, ...data, projectId: ctx.projectId } });

    if (shardsCompleted < shardTotal) {
      await tx.testRun.updateMany({ where: { id: runId }, data: { shardsCompleted, lastActivityAt: now } });
      return { response: { runStatus: "RUNNING" as const, shardsCompleted, shardTotal }, event: null };
    }

    const latestFinish = new Date(Math.max(finishedAt.getTime(), totals._max.finishedAt?.getTime() ?? -Infinity));
    const event = await finalizeRun(tx, runId, shardsCompleted, latestFinish, now);
    return { response: { runStatus: event.status, shardsCompleted, shardTotal }, event };
  });
  if (!completed) throw new ApiError(401, "Missing or invalid API key.", "INVALID_API_KEY");
  return completed;
}
