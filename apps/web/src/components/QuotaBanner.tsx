"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchOrgUsage, quotaBanner } from "../lib/org-usage";
import { useWorkspace } from "../providers/WorkspaceProvider";

/**
 * Run-quota banner for the active org (FR-PLAN-02). It warns from 80% of the monthly quota and says plainly when new
 * runs are refused. Unlimited plans, orgs under the warning share and failed reads show nothing.
 */
export function QuotaBanner() {
  const { activeOrg } = useWorkspace();
  const orgId = activeOrg?.id ?? null;
  const usage = useQuery({
    queryKey: ["org-usage", orgId],
    enabled: orgId !== null,
    queryFn: ({ signal }) => fetchOrgUsage(orgId ?? "", signal),
    staleTime: 60_000,
    retry: false,
  });
  const content = usage.data ? quotaBanner(usage.data) : null;
  if (!content) return null;
  return (
    <div
      role="status"
      data-tone={content.tone}
      className={
        content.tone === "exhausted"
          ? "mb-6 rounded-md border border-destructive bg-destructive/10 p-3 text-sm text-foreground"
          : "mb-6 rounded-md border border-border bg-muted p-3 text-sm text-foreground"
      }
    >
      {content.message}
    </div>
  );
}
