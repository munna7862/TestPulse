import { describe, expect, it } from "vitest";
import { AnalyticsDailyQuerySchema, analyticsRate, MAX_ANALYTICS_DAYS } from "./analytics";

describe("daily analytics query", () => {
  it("[SC-ANL-008] defaults to the all-branches total and accepts up to the day limit", () => {
    expect(AnalyticsDailyQuerySchema.parse({ from: "2026-12-01", to: "2026-12-01" })).toEqual({
      from: "2026-12-01",
      to: "2026-12-01",
      branch: "*",
    });
    const last = new Date(Date.parse("2026-01-01T00:00:00Z") + (MAX_ANALYTICS_DAYS - 1) * 86_400_000);
    expect(
      AnalyticsDailyQuerySchema.safeParse({ from: "2026-01-01", to: last.toISOString().slice(0, 10) }).success,
    ).toBe(true);
    const over = new Date(last.getTime() + 86_400_000).toISOString().slice(0, 10);
    expect(AnalyticsDailyQuerySchema.safeParse({ from: "2026-01-01", to: over }).success).toBe(false);
    expect(AnalyticsDailyQuerySchema.safeParse({ from: "2026-12-02", to: "2026-12-01" }).success).toBe(false);
  });

  it("[SC-ANL-008] rounds rates to four places and has none without a denominator", () => {
    expect(analyticsRate(1, 3)).toBe(0.3333);
    expect(analyticsRate(2, 3)).toBe(0.6667);
    expect(analyticsRate(0, 0)).toBeNull();
  });
});
