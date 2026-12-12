import { afterEach, describe, expect, it, vi } from "vitest";
import type * as apiClient from "./api-client";
import { ApiClientError } from "./api-client";
import {
  analyticsDashboardPath,
  analyticsExportPath,
  exportFilename,
  fetchAnalyticsExport,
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
vi.mock("./api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof apiClient>()),
  createApiClient: () => request,
}));
afterEach(() => {
  request.mockReset();
  vi.unstubAllGlobals();
});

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

describe("analytics export", () => {
  const span = { from: "2026-11-13", to: "2026-12-12" };

  it("builds the export URL and applies the branch to daily totals only", () => {
    expect(analyticsExportPath("p 1", span, "daily", "csv", " main ")).toBe(
      "/api/v1/projects/p%201/analytics/export?format=csv&view=daily&from=2026-11-13&to=2026-12-12&branch=main",
    );
    expect(analyticsExportPath("p1", span, "test-cases", "json", "main")).toBe(
      "/api/v1/projects/p1/analytics/export?format=json&view=test-cases&from=2026-11-13&to=2026-12-12",
    );
  });

  it("takes the server's file name and falls back to a dated one", () => {
    expect(exportFilename('attachment; filename="web-daily.csv"', "daily", span, "csv")).toBe("web-daily.csv");
    expect(exportFilename('attachment; filename="../etc/x"', "daily", span, "csv")).toBe(
      "testpulse-daily-2026-11-13-to-2026-12-12.csv",
    );
    expect(exportFilename(null, "test-cases", span, "json")).toBe("testpulse-test-cases-2026-11-13-to-2026-12-12.json");
  });

  it("returns the file, and turns a row-cap refusal or a wrong file type into errors", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;

    fetchMock.mockResolvedValueOnce(
      new Response("date,runs\n", {
        headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="d.csv"' },
      }),
    );
    const file = await fetchAnalyticsExport("p1", span, "daily", "csv", "", signal);
    expect(file.filename).toBe("d.csv");
    expect(await file.blob.text()).toBe("date,runs\n");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: "same-origin", headers: { accept: "text/csv" } });

    fetchMock.mockResolvedValueOnce(
      Response.json(
        { success: false, error: { code: "PAYLOAD_TOO_LARGE", message: "Pick a shorter range" } },
        { status: 413, headers: { "content-type": "application/json" } },
      ),
    );
    const refused = await fetchAnalyticsExport("p1", span, "test-cases", "csv", "", signal).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ApiClientError);
    expect(refused).toMatchObject({ status: 413, error: { code: "PAYLOAD_TOO_LARGE" } });

    fetchMock.mockResolvedValueOnce(new Response("<html>", { headers: { "content-type": "text/html" } }));
    await expect(fetchAnalyticsExport("p1", span, "daily", "json", "", signal)).rejects.toThrow(
      "The server did not return the requested file type.",
    );
  });
});
