import { z } from "zod";

/** Analytics windows are whole UTC days; the API answers at most this many days at once (aggregates keep 365). */
export const MAX_ANALYTICS_DAYS = 366;
const DAY_MS = 86_400_000;

const UtcDaySchema = z.iso.date();
const CountSchema = z.int().min(0);
const RateSchema = z.number().min(0).max(1).nullable();
const DurationSchema = z.int().min(0).nullable();

/** `branch` defaults to `*`, the all-branches total. */
export const AnalyticsDailyQuerySchema = z
  .strictObject({
    from: UtcDaySchema,
    to: UtcDaySchema,
    branch: z.string().trim().min(1).max(255).default("*"),
  })
  .superRefine(({ from, to }, ctx) => {
    const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1;
    if (span < 1) ctx.addIssue({ code: "custom", path: ["to"], message: "to must not be before from." });
    if (span > MAX_ANALYTICS_DAYS) {
      ctx.addIssue({ code: "custom", path: ["to"], message: `At most ${MAX_ANALYTICS_DAYS} days at once.` });
    }
  });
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
