"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@testpulse/ui";
import { useId } from "react";
import { formatQuarantineDuration, formatQuarantineRate, readQuarantineMetrics } from "../lib/quarantines";
import { isRunAccessError } from "../lib/run-detail";

type Props = { scope: string; projectId: string; deny: () => void };

export function QuarantineHealth({ scope, projectId, deny }: Props) {
  const heading = useId();
  const metrics = useQuery({
    retry: false,
    gcTime: 0,
    queryKey: ["quarantine-metrics", scope, projectId],
    queryFn: async ({ signal }) => {
      try {
        return await readQuarantineMetrics(projectId, signal);
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) deny();
        throw error;
      }
    },
  });

  return (
    <section aria-labelledby={heading} className="space-y-2 rounded-lg border border-border bg-card p-4">
      <h2 id={heading} className="text-lg font-semibold">
        Quarantine health
      </h2>
      {metrics.isPending ? (
        <p role="status" className="text-sm">
          Loading quarantine health…
        </p>
      ) : metrics.isError ? (
        <div className="space-y-2">
          <p className="text-sm text-destructive">Couldn’t load quarantine health.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void metrics.refetch()}>
            Retry quarantine health
          </Button>
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3 lg:grid-cols-6">
            {[
              ["Open", String(metrics.data.openCount)],
              ["Escalated", String(metrics.data.escalatedOpenCount)],
              ["Overdue", String(metrics.data.overdueOpenCount)],
              ["Mean time to resolve", formatQuarantineDuration(metrics.data.mttrMs)],
              ["Resolved within SLA", formatQuarantineRate(metrics.data.resolvedWithinSlaRate)],
              ["Resolved, not dismissed", formatQuarantineRate(metrics.data.resolutionRate)],
            ].map(([term, value]) => (
              <div key={term}>
                <dt className="text-muted-foreground">{term}</dt>
                <dd className="text-base font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-muted-foreground">
            {metrics.data.resolvedCount === 0
              ? "No resolved quarantines yet, so there is no time to resolve."
              : `Based on ${metrics.data.resolvedCount} resolved and ${metrics.data.dismissedCount} dismissed quarantines. Dismissed ones don’t count toward time to resolve.`}
          </p>
        </>
      )}
    </section>
  );
}
