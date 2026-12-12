import { createTenantDb, findRetentionProjects, type PrismaClient } from "@testpulse/db";
import { effectiveRetentionDays } from "@testpulse/shared";

const DAY_MS = 86_400_000;
const PROJECT_PAGE = 100;
/** Finished runs taken per pass; each pass deletes their results in chunks, then the runs. */
const RUN_PAGE = 100;
/** Results deleted per statement, so one huge run never becomes one huge delete. */
const RESULT_CHUNK = 2_000;

export interface RetentionTarget {
  orgId: string;
  projectId: string;
}

export interface RetentionSummary {
  projects: number;
  runsDeleted: number;
  resultsDeleted: number;
}

/**
 * Deletes one project's finished runs created before `cutoff`, with their results, shards and batches (FR-PLAN-03).
 * Results go first in chunks, then the runs, whose cascade removes what is left. Daily metrics, test cases and
 * quarantine records are kept. Runs still RUNNING are left to the reaper, and a project that is deleted or not in
 * the org is skipped. Selected by time, so it is catch-up safe
 * and a rerun only repeats what did not finish.
 */
export async function purgeExpiredRuns(
  base: PrismaClient,
  target: RetentionTarget,
  cutoff: Date,
): Promise<{ runsDeleted: number; resultsDeleted: number }> {
  const tenant = createTenantDb(base, target);
  // Project-scoped models filter by project only, so confirm the project is a live one of this org first.
  const project = await tenant.project.findFirst({
    where: { id: target.projectId, deletedAt: null },
    select: { id: true },
  });
  if (!project) return { runsDeleted: 0, resultsDeleted: 0 };
  let runsDeleted = 0;
  let resultsDeleted = 0;
  for (;;) {
    const runs = await tenant.testRun.findMany({
      where: { createdAt: { lt: cutoff }, status: { not: "RUNNING" } },
      select: { id: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: RUN_PAGE,
    });
    if (runs.length === 0) return { runsDeleted, resultsDeleted };
    const runIds = runs.map((run) => run.id);
    for (;;) {
      const results = await tenant.testResult.findMany({
        where: { runId: { in: runIds } },
        select: { id: true },
        take: RESULT_CHUNK,
      });
      if (results.length === 0) break;
      const { count } = await tenant.testResult.deleteMany({ where: { id: { in: results.map((r) => r.id) } } });
      resultsDeleted += count;
    }
    const { count } = await tenant.testRun.deleteMany({
      where: { id: { in: runIds }, status: { not: "RUNNING" } },
    });
    runsDeleted += count;
  }
}

/**
 * Daily retention sweep: for every live project, keeps `min(project.retentionDays, plan maximum)` days of raw run
 * history and deletes older finished runs (master plan §8).
 */
export async function sweepExpiredRuns(base: PrismaClient, now: Date): Promise<RetentionSummary> {
  const summary: RetentionSummary = { projects: 0, runsDeleted: 0, resultsDeleted: 0 };
  let afterId: string | undefined;
  for (;;) {
    const page = await findRetentionProjects(base, afterId, PROJECT_PAGE);
    for (const project of page) {
      const days = effectiveRetentionDays(project.org.planTier, project.retentionDays);
      // Whole UTC days only, so a day is never left with part of its runs (its daily rows stay as computed).
      const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - days * DAY_MS);
      const deleted = await purgeExpiredRuns(base, { orgId: project.orgId, projectId: project.id }, cutoff);
      if (deleted.runsDeleted > 0 || deleted.resultsDeleted > 0) summary.projects += 1;
      summary.runsDeleted += deleted.runsDeleted;
      summary.resultsDeleted += deleted.resultsDeleted;
    }
    if (page.length < PROJECT_PAGE) return summary;
    afterId = page.at(-1)?.id;
  }
}
