import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyticsDashboardPath,
  analyticsWindow,
  barHeights,
  branchPairProblem,
  fetchBranchComparison,
  fetchDailyAnalytics,
  fetchLeaderboards,
  fetchMttr,
  formatDuration,
  formatDurationChange,
  formatRate,
  formatRateChange,
  formatResolution,
} from "./analytics";

const request = vi.hoisted(() => vi.fn());
vi.mock("./api-client", () => ({ createApiClient: () => request }));
afterEach(() => request.mockReset());

describe("project analytics client", () => {
  it("encodes both workspace URL segments", () => {
    expect(analyticsDashboardPath("acme labs", "web/admin")).toBe("/o/acme%20labs/p/web%2Fadmin/analytics");
  });

  it("ends the window on the UTC day of now, inclusive of both ends", () => {
    expect(analyticsWindow(7, new Date("2026-12-12T23:30:00-05:00"))).toEqual({ from: "2026-12-07", to: "2026-12-13" });
    expect(analyticsWindow(1, new Date("2026-03-01T00:00:00Z"))).toEqual({ from: "2026-03-01", to: "2026-03-01" });
    expect(analyticsWindow(30, new Date("2026-03-01T12:00:00Z"))).toEqual({ from: "2026-01-31", to: "2026-03-01" });
  });

  it("asks for the daily series of the project, with the branch only when one is given", async () => {
    const signal = new AbortController().signal;
    const window = { from: "2026-12-01", to: "2026-12-07" };
    request.mockResolvedValue({ success: true });
    await fetchDailyAnalytics("p 1", window, "  ", signal);
    await fetchDailyAnalytics("p 1", window, " release/1 ", signal);
    expect(request).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ path: "/api/v1/projects/p%201/analytics/daily?from=2026-12-01&to=2026-12-07" }),
    );
    expect(request).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        path: "/api/v1/projects/p%201/analytics/daily?from=2026-12-01&to=2026-12-07&branch=release%2F1",
      }),
    );
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ parseEnvelope: true, signal }));
  });

  it("asks for the leaderboards of the same window", async () => {
    const signal = new AbortController().signal;
    request.mockResolvedValue({ success: true });
    await fetchLeaderboards("project", { from: "2026-11-13", to: "2026-12-12" }, signal);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "/api/v1/projects/project/analytics/leaderboards?from=2026-11-13&to=2026-12-12",
        signal,
      }),
    );
  });

  it("formats rates and durations for people", () => {
    expect([formatRate(null), formatRate(0), formatRate(0.93456), formatRate(1)]).toEqual([
      "—",
      "0.0%",
      "93.5%",
      "100.0%",
    ]);
    expect([formatDuration(null), formatDuration(850), formatDuration(12_400), formatDuration(185_000)]).toEqual([
      "—",
      "850 ms",
      "12.4 s",
      "3m 05s",
    ]);
  });

  it("scales bars to the largest value and keeps days without data empty", () => {
    expect(barHeights([2, null, 4, 0])).toEqual([0.5, null, 1, 0]);
    expect(barHeights([null, 0])).toEqual([null, 0]);
    expect(barHeights([])).toEqual([]);
  });

  it("[SC-ANL-005] asks for MTTR and a branch comparison over the same window", async () => {
    const signal = new AbortController().signal;
    const window = { from: "2026-11-13", to: "2026-12-12" };
    request.mockResolvedValue({ success: true });
    await fetchMttr("p 1", window, signal);
    await fetchBranchComparison("p 1", window, { base: "main", compare: "release/2" }, signal);
    expect(request).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ path: "/api/v1/projects/p%201/analytics/mttr?from=2026-11-13&to=2026-12-12", signal }),
    );
    expect(request).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        path: "/api/v1/projects/p%201/analytics/branches?from=2026-11-13&to=2026-12-12&base=main&compare=release%2F2",
        signal,
      }),
    );
  });

  it("[SC-ANL-005] explains why a branch pair can't be compared", () => {
    expect(branchPairProblem({ base: "main", compare: "" })).toBe("Enter both branch names.");
    expect(branchPairProblem({ base: "*", compare: "main" })).toBe("Name a branch; * means all branches.");
    expect(branchPairProblem({ base: "main", compare: " main " })).toBe("Pick two different branches.");
    expect(branchPairProblem({ base: "main", compare: "release" })).toBeNull();
  });

  it("[SC-ANL-005] formats resolution times and signed changes", () => {
    expect([formatResolution(null), formatResolution(5.5 * 3_600_000), formatResolution(77 * 3_600_000)]).toEqual([
      "—",
      "5.5 h",
      "3.2 d",
    ]);
    expect([formatRateChange(null), formatRateChange(0.025), formatRateChange(-0.1), formatRateChange(0)]).toEqual([
      "—",
      "+2.5 pts",
      "−10.0 pts",
      "0.0 pts",
    ]);
    expect([formatDurationChange(null), formatDurationChange(1_200), formatDurationChange(-850)]).toEqual([
      "—",
      "+1.2 s",
      "−850 ms",
    ]);
  });
});
