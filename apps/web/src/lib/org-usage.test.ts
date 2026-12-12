import type { OrgUsage } from "@testpulse/shared";
import { describe, expect, it, vi } from "vitest";
import { fetchOrgUsage, quotaBanner } from "./org-usage";

// The API client binds the global fetch when the module loads, so the stub goes in before the imports run.
const { fetchMock } = vi.hoisted(() => {
  const mock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", mock);
  return { fetchMock: mock };
});

const usage = (used: number, limit: number | null): OrgUsage => ({
  planTier: limit === null ? "ENTERPRISE" : "FREE",
  runs: { used, limit, periodStart: "2026-12-01T00:00:00.000Z", resetsAt: "2027-01-01T00:00:00.000Z" },
  members: { used: 1, limit: 3 },
  projects: { used: 1, limit: 2 },
  retentionDays: 7,
});

describe("quotaBanner", () => {
  it("[SC-PLAN-003] says nothing under 80% of the quota or on an unlimited plan", () => {
    expect(quotaBanner(usage(0, 500))).toBeNull();
    expect(quotaBanner(usage(399, 500))).toBeNull();
    expect(quotaBanner(usage(12_000, null))).toBeNull();
  });

  it("[SC-PLAN-003] warns from 80% and names the UTC reset day", () => {
    expect(quotaBanner(usage(400, 500))).toEqual({
      tone: "warning",
      message: "This organization has used 400 of 500 test runs this month. The count resets on January 1 (UTC).",
    });
  });

  it("[SC-PLAN-003] says new runs are refused once the quota is used up, also past it", () => {
    const full = quotaBanner(usage(10_000, 10_000));
    expect(full?.tone).toBe("exhausted");
    expect(full?.message).toBe(
      "This organization has used all 10,000 test runs for this month. New runs are refused until January 1 (UTC).",
    );
    expect(quotaBanner(usage(501, 500))?.tone).toBe("exhausted");
  });
});

describe("fetchOrgUsage", () => {
  it("[SC-PLAN-003] reads the org's usage endpoint and parses the envelope's data", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true, data: usage(3, 500) }), { status: 200 }),
    );
    await expect(fetchOrgUsage("org/1")).resolves.toEqual(usage(3, 500));
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/v1/orgs/org%2F1/usage",
      expect.objectContaining({ method: "GET" }),
    );
  });
});
