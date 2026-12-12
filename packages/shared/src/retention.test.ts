import { describe, expect, it } from "vitest";
import { effectiveRetentionDays } from "./plans";

describe("effectiveRetentionDays", () => {
  it("[SC-PLAN-004] keeps the project's setting, capped by the plan's maximum", () => {
    expect(effectiveRetentionDays("FREE", 30)).toBe(7);
    expect(effectiveRetentionDays("FREE", 3)).toBe(3);
    expect(effectiveRetentionDays("PRO", 30)).toBe(30);
    expect(effectiveRetentionDays("PRO", 365)).toBe(90);
    expect(effectiveRetentionDays("ENTERPRISE", 365)).toBe(365);
  });
});
