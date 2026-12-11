import { findStaleRuns, type PrismaClient, withIngestRunLock } from "@testpulse/db";
import type { RunRealtimeEvent } from "@testpulse/shared";
import { countResults, runCounterColumns } from "../modules/ingest/run-counters";
import type { RealtimePublisher } from "../realtime/publisher";
import type { JobData } from "./registry";

/** A run with no reporter activity for this long is timed out (master plan §4.2, ADR-007). */
export const STALE_RUN_AFTER_MS = 30 * 60_000;

type RunRef = JobData<"flaky-analysis">;
type CompletedPayload = Extract<RunRealtimeEvent, { type: "run:completed" }>["payload"];
type Publisher = Pick<RealtimePublisher, "emit">;

/**
 * Times out one run under the same locks as ingestion, so a late result batch or shard completion
 * either lands first (and the run is no longer stale) or is refused afterwards. Returns the
 * `run:completed` payload only to the caller that changed the run, so it is published once.
 */
export async function timeOutStaleRun(db: PrismaClient, ref: RunRef, now: Date): Promise<CompletedPayload | null> {
  const cutoff = new Date(now.getTime() - STALE_RUN_AFTER_MS);
  const result = await withIngestRunLock(db, ref, ref.runId, async (tx, locked) => {
    if (locked?.status !== "RUNNING") return null;
    const run = await tx.testRun.findFirst({
      where: { id: ref.runId, status: "RUNNING", lastActivityAt: { lt: cutoff } },
      select: { startedAt: true, lastActivityAt: true },
    });
    if (!run) return null;
    const counters = await countResults(tx, ref.runId);
    // The run ended, as far as anyone can tell, at its last activity; `now` would overstate it by 30 minutes.
    const finishedAt = run.lastActivityAt;
    const durationMs = Math.min(2_147_483_647, Math.max(0, finishedAt.getTime() - run.startedAt.getTime()));
    const updated = await tx.testRun.updateMany({
      where: { id: ref.runId, status: "RUNNING" },
      data: {
        status: "TIMED_OUT",
        finishedAt,
        durationMs,
        // Nothing to dispatch: a timed-out run is neither a failure nor a recovery, and its results are incomplete.
        completionDispatchPending: false,
        flakyAnalysisPending: false,
        completionDomainEvent: null,
        ...runCounterColumns(counters),
      },
    });
    return updated.count === 1 ? { runId: ref.runId, status: "TIMED_OUT" as const, counters, durationMs } : null;
  });
  return result ?? null;
}

/** Catch-up safe: selects by state and time, so a worker that slept still finds every stale run. */
export async function sweepStaleRuns(db: PrismaClient, now: Date, realtime?: Partial<Publisher>): Promise<number> {
  const stale = await findStaleRuns(db, new Date(now.getTime() - STALE_RUN_AFTER_MS));
  let timedOut = 0;
  for (const { id: runId, projectId, project } of stale) {
    const ref = { orgId: project.orgId, projectId, runId };
    const payload = await timeOutStaleRun(db, ref, now);
    if (!payload) continue;
    timedOut++;
    // Best effort, like the ingest route: viewers that miss it refetch on reconnect.
    await realtime
      ?.emit?.({ type: "run:completed", orgId: ref.orgId, projectId, occurredAt: now.toISOString(), payload })
      .catch(() => undefined);
  }
  return timedOut;
}
