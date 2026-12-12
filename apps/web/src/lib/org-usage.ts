import { type OrgUsage, OrgUsageResponseSchema } from "@testpulse/shared";
import { createApiClient } from "./api-client";

const request = createApiClient();

/** Share of the monthly run quota at which the banner starts warning. */
export const RUN_QUOTA_WARNING_SHARE = 0.8;

export function fetchOrgUsage(orgId: string, signal?: AbortSignal): Promise<OrgUsage> {
  return request({
    path: `/api/v1/orgs/${encodeURIComponent(orgId)}/usage`,
    schema: OrgUsageResponseSchema.shape.data,
    ...(signal ? { signal } : {}),
  });
}

export interface QuotaBannerContent {
  tone: "warning" | "exhausted";
  message: string;
}

const RESET_DATE = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const COUNT = new Intl.NumberFormat("en-US");

/**
 * What the run-quota banner says for this usage, or `null` when there is nothing to say: unlimited plans and orgs
 * under the warning share show no banner. The reset date is the first of next month in UTC, as the API counts it.
 */
export function quotaBanner(usage: OrgUsage): QuotaBannerContent | null {
  const { used, limit, resetsAt } = usage.runs;
  if (limit === null) return null;
  const resets = RESET_DATE.format(new Date(resetsAt));
  if (used >= limit) {
    return {
      tone: "exhausted",
      message: `This organization has used all ${COUNT.format(limit)} test runs for this month. New runs are refused until ${resets} (UTC).`,
    };
  }
  if (used >= limit * RUN_QUOTA_WARNING_SHARE) {
    return {
      tone: "warning",
      message: `This organization has used ${COUNT.format(used)} of ${COUNT.format(limit)} test runs this month. The count resets on ${resets} (UTC).`,
    };
  }
  return null;
}
