import {
  createTenantDb,
  findDailyMetricProjects,
  findStaleDailyMetricDays,
  recomputeDailyMetrics,
  type PrismaClient,
  utcDay,
} from "@testpulse/db";

const DAY_MS = 86_400_000;
const PROJECT_PAGE = 100;
/** A backfill covers at most this many days per call; aggregates are kept for up to 365 days. */
export const MAX_BACKFILL_DAYS = 400;

export type DailyMetricTarget = { orgId: string; projectId: string };
export type RebuildSummary = { projects: number; projectDays: number };

/** Every UTC day from `from` to `to`, both included. */
export function utcDaysBetween(from: string, to: string): string[] {
  const start = Date.parse(`${from}T00:00:00.000Z`);
  const end = Date.parse(`${to}T00:00:00.000Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || utcDay(new Date(start)) !== from || utcDay(new Date(end)) !== to) {
    throw new RangeError("Days must be UTC calendar days written as YYYY-MM-DD.");
  }
  if (end < start) throw new RangeError("The first day must not be after the last day.");
  const count = (end - start) / DAY_MS + 1;
  if (count > MAX_BACKFILL_DAYS) throw new RangeError(`A backfill covers at most ${MAX_BACKFILL_DAYS} days.`);
  return Array.from({ length: count }, (_, i) => utcDay(new Date(start + i * DAY_MS)));
}

async function rebuildProject(base: PrismaClient, target: DailyMetricTarget, days: string[]): Promise<number> {
  const tenant = createTenantDb(base, target);
  let rebuilt = 0;
  // One short transaction per project day keeps locks small; a rerun repeats only what did not finish.
  for (const day of days) {
    if (await tenant.$transaction((tx) => recomputeDailyMetrics(tx, target, day))) rebuilt++;
  }
  return rebuilt;
}

/**
 * Rebuilds the given UTC days for one project, or for every live project when no target is given. Idempotent:
 * each project day is deleted and re-inserted from the raw data, so running it twice gives the same rows.
 */
export async function rebuildDailyMetrics(
  base: PrismaClient,
  days: string[],
  target?: DailyMetricTarget,
): Promise<RebuildSummary> {
  if (target) {
    const projectDays = await rebuildProject(base, target, days);
    return { projects: projectDays > 0 ? 1 : 0, projectDays };
  }
  const summary: RebuildSummary = { projects: 0, projectDays: 0 };
  let afterId: string | undefined;
  for (;;) {
    const page = await findDailyMetricProjects(base, afterId, PROJECT_PAGE);
    for (const project of page) {
      summary.projectDays += await rebuildProject(base, { orgId: project.orgId, projectId: project.id }, days);
      summary.projects++;
    }
    if (page.length < PROJECT_PAGE) return summary;
    afterId = page.at(-1)?.id;
  }
}

/** Nightly reconciliation (00:15 UTC): recomputes the previous UTC day for every live project, replacing drift. */
export async function reconcileDailyMetrics(base: PrismaClient, now: Date): Promise<RebuildSummary> {
  return await rebuildDailyMetrics(base, [utcDay(new Date(now.getTime() - DAY_MS))]);
}

export type BackfillRequest = { days: string[]; target?: DailyMetricTarget };

/** Reads `--from YYYY-MM-DD --to YYYY-MM-DD [--org <id> --project <id>]` for the backfill command. */
export function parseBackfillArgs(argv: string[]): BackfillRequest {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (!flag || !["--from", "--to", "--org", "--project"].includes(flag) || !value || value.startsWith("--")) {
      throw new RangeError("Usage: --from YYYY-MM-DD --to YYYY-MM-DD [--org <orgId> --project <projectId>]");
    }
    values.set(flag, value);
  }
  const from = values.get("--from");
  const to = values.get("--to");
  if (!from || !to) throw new RangeError("Both --from and --to are required.");
  const orgId = values.get("--org");
  const projectId = values.get("--project");
  if ((orgId === undefined) !== (projectId === undefined)) {
    throw new RangeError("Give --org and --project together, or neither for every live project.");
  }
  const days = utcDaysBetween(from, to);
  return orgId && projectId ? { days, target: { orgId, projectId } } : { days };
}

/**
 * Incremental update, run inside the minute sweep: rebuilds today's (and, just after midnight, yesterday's) rows
 * for projects with a run that finished or changed since those rows were computed. Bounded per tick.
 */
export async function refreshDailyMetrics(base: PrismaClient, now: Date, take = 20): Promise<number> {
  let rebuilt = 0;
  for (const { orgId, projectId, day } of await findStaleDailyMetricDays(base, now, take)) {
    rebuilt += await rebuildProject(base, { orgId, projectId }, [day]);
  }
  return rebuilt;
}
