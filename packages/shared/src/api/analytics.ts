import { z } from "zod";

/** Analytics windows are whole UTC days; the API answers at most this many days at once (aggregates keep 365). */
export const MAX_ANALYTICS_DAYS = 366;
const DAY_MS = 86_400_000;

const UtcDaySchema = z.iso.date();
const CountSchema = z.int().min(0);
const RateSchema = z.number().min(0).max(1).nullable();
const DurationSchema = z.int().min(0).nullable();

/** Inclusive UTC day window: `to` not before `from`, at most MAX_ANALYTICS_DAYS days. */
function checkWindow({ from, to }: { from: string; to: string }, ctx: z.RefinementCtx) {
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1;
  if (span < 1) ctx.addIssue({ code: "custom", path: ["to"], message: "to must not be before from." });
  if (span > MAX_ANALYTICS_DAYS) {
    ctx.addIssue({ code: "custom", path: ["to"], message: `At most ${MAX_ANALYTICS_DAYS} days at once.` });
  }
}

/** `branch` defaults to `*`, the all-branches total. */
export const AnalyticsDailyQuerySchema = z
  .strictObject({
    from: UtcDaySchema,
    to: UtcDaySchema,
    branch: z.string().trim().min(1).max(255).default("*"),
  })
  .superRefine(checkWindow);
export type AnalyticsDailyQuery = z.infer<typeof AnalyticsDailyQuerySchema>;

/**
 * One UTC day. `runPassRate` is passed runs over all finished runs; `testPassRate` is passed results over results
 * that ran (skipped left out; a flaky result is not a clean pass). Rates are null with nothing to divide by.
 */
export const AnalyticsDailyPointSchema = z.strictObject({
  date: UtcDaySchema,
  runCount: CountSchema,
  passedRunCount: CountSchema,
  failedRunCount: CountSchema,
  runPassRate: RateSchema,
  resultCount: CountSchema,
  passedResultCount: CountSchema,
  failedResultCount: CountSchema,
  flakyResultCount: CountSchema,
  skippedResultCount: CountSchema,
  testPassRate: RateSchema,
  avgRunDurationMs: DurationSchema,
  p95RunDurationMs: DurationSchema,
});
export type AnalyticsDailyPoint = z.infer<typeof AnalyticsDailyPointSchema>;

export const AnalyticsDailyResponseSchema = z.strictObject({
  success: z.literal(true),
  data: z.strictObject({
    branch: z.string(),
    from: UtcDaySchema,
    to: UtcDaySchema,
    days: z.array(AnalyticsDailyPointSchema),
  }),
});
export type AnalyticsDailyResponse = z.infer<typeof AnalyticsDailyResponseSchema>;

/** Rounds a share to four decimal places, or null when there is nothing to divide by. */
export function analyticsRate(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 10_000) / 10_000 : null;
}

export const LeaderboardKindSchema = z.enum(["failing", "slowest", "flakiest"]);
export type LeaderboardKindName = z.infer<typeof LeaderboardKindSchema>;

/** Leaderboards cover the same inclusive UTC day window as the daily series; `limit` is per board. */
export const AnalyticsLeaderboardQuerySchema = z
  .strictObject({
    from: UtcDaySchema,
    to: UtcDaySchema,
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .superRefine(checkWindow);

export const LeaderboardEntrySchema = z.strictObject({
  rank: z.int().min(1),
  testCaseId: z.uuid(),
  title: z.string(),
  resultCount: CountSchema,
  failedCount: CountSchema,
  flakyCount: CountSchema,
  failureRate: RateSchema,
  avgDurationMs: DurationSchema,
  lastFailedOn: UtcDaySchema.nullable(),
  lastFlakyOn: UtcDaySchema.nullable(),
  flakyScore: CountSchema,
});
export type LeaderboardEntry = z.infer<typeof LeaderboardEntrySchema>;

export const AnalyticsLeaderboardResponseSchema = z.strictObject({
  success: z.literal(true),
  data: z.strictObject({
    from: UtcDaySchema,
    to: UtcDaySchema,
    failing: z.array(LeaderboardEntrySchema),
    slowest: z.array(LeaderboardEntrySchema),
    flakiest: z.array(LeaderboardEntrySchema),
  }),
});
export type AnalyticsLeaderboardResponse = z.infer<typeof AnalyticsLeaderboardResponseSchema>;

/** Quarantine resolution trend over the same inclusive UTC day window as the other analytics. */
export const AnalyticsMttrQuerySchema = z
  .strictObject({ from: UtcDaySchema, to: UtcDaySchema })
  .superRefine(checkWindow);

/**
 * Records closed in one ISO week (Monday, UTC). Mean and median count RESOLVED records only (time from quarantine to
 * close); DISMISSED records are counted on their own so they never make resolution look faster.
 */
export const MttrWeekSchema = z.strictObject({
  weekStart: UtcDaySchema,
  resolvedCount: CountSchema,
  meanResolutionMs: DurationSchema,
  medianResolutionMs: DurationSchema,
  dismissedCount: CountSchema,
});
export type MttrWeek = z.infer<typeof MttrWeekSchema>;

export const AnalyticsMttrResponseSchema = z.strictObject({
  success: z.literal(true),
  data: z.strictObject({
    from: UtcDaySchema,
    to: UtcDaySchema,
    resolvedCount: CountSchema,
    meanResolutionMs: DurationSchema,
    medianResolutionMs: DurationSchema,
    dismissedCount: CountSchema,
    weeks: z.array(MttrWeekSchema),
  }),
});
export type AnalyticsMttrResponse = z.infer<typeof AnalyticsMttrResponseSchema>;

const BranchNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((value) => value !== "*", "Name a branch; * is the all-branches total.");

/** Two named branches over the same window; `base` and `compare` must differ. */
export const AnalyticsBranchQuerySchema = z
  .strictObject({ from: UtcDaySchema, to: UtcDaySchema, base: BranchNameSchema, compare: BranchNameSchema })
  .superRefine((query, ctx) => {
    checkWindow(query, ctx);
    if (query.base === query.compare) {
      ctx.addIssue({ code: "custom", path: ["compare"], message: "compare must differ from base." });
    }
  });

/** One branch's totals over the window. `avgRunDurationMs` weights each day's average by its run count. */
export const BranchTotalsSchema = z.strictObject({
  branch: z.string(),
  daysWithRuns: CountSchema,
  runCount: CountSchema,
  passedRunCount: CountSchema,
  failedRunCount: CountSchema,
  runPassRate: RateSchema,
  resultCount: CountSchema,
  failedResultCount: CountSchema,
  flakyResultCount: CountSchema,
  testPassRate: RateSchema,
  avgRunDurationMs: DurationSchema,
});
export type BranchTotals = z.infer<typeof BranchTotalsSchema>;

/** `difference` is compare minus base; null where either side has nothing to measure. */
export const AnalyticsBranchResponseSchema = z.strictObject({
  success: z.literal(true),
  data: z.strictObject({
    from: UtcDaySchema,
    to: UtcDaySchema,
    base: BranchTotalsSchema,
    compare: BranchTotalsSchema,
    difference: z.strictObject({
      runPassRate: z.number().min(-1).max(1).nullable(),
      testPassRate: z.number().min(-1).max(1).nullable(),
      avgRunDurationMs: z.int().nullable(),
    }),
  }),
});
export type AnalyticsBranchResponse = z.infer<typeof AnalyticsBranchResponseSchema>;

export const AnalyticsExportViewSchema = z.enum(["daily", "test-cases"]);
export type AnalyticsExportView = z.infer<typeof AnalyticsExportViewSchema>;

/**
 * Export of one analytics view as CSV or JSON over the usual window. `daily` is the project's daily rows for `branch`
 * (default `*`, all branches); `test-cases` is one row per test case per day. `branch` applies to `daily` only.
 */
export const AnalyticsExportQuerySchema = z
  .strictObject({
    format: z.enum(["csv", "json"]),
    view: AnalyticsExportViewSchema,
    from: UtcDaySchema,
    to: UtcDaySchema,
    branch: z.string().trim().min(1).max(255).default("*"),
  })
  .superRefine(checkWindow);
export type AnalyticsExportQuery = z.infer<typeof AnalyticsExportQuerySchema>;
