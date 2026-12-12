import { Button, Skeleton } from "@testpulse/ui";
import Link from "next/link";
import { useId } from "react";
import { runDashboardPath, runFailureSummary, type ProjectRun } from "../lib/runs";

export function RunningNow({
  rows,
  hasMore,
  pending,
  failed,
  refresh,
  orgSlug,
  projectSlug,
}: {
  rows: ProjectRun[];
  hasMore: boolean;
  pending: boolean;
  failed: boolean;
  refresh: () => void;
  orgSlug: string;
  projectSlug: string;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 id={titleId} className="text-sm font-semibold">
          Running now
        </h2>
        {hasMore && !failed && (
          <Link className="text-sm font-medium text-primary-link hover:underline" href="/runs?status=running">
            View all running runs
          </Link>
        )}
      </div>
      {pending ? (
        <div role="status" aria-label="Loading running runs" className="p-4">
          <Skeleton className="h-12 w-full" />
        </div>
      ) : failed ? (
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
          <p role="status" className="text-muted-foreground">
            Couldn’t load current runs.
          </p>
          <Button variant="outline" size="sm" onClick={refresh}>
            Refresh running runs
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">No test runs in progress.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((run) => {
            const reported = run.counters.total;
            const expected = run.expectedTestCount !== null && run.expectedTestCount > 0 ? run.expectedTestCount : null;
            return (
              <li
                key={run.id}
                className="grid items-center gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold">#{run.runNumber}</p>
                  <p className="truncate font-mono text-xs text-muted-foreground" title={run.branch}>
                    {run.branch} · {run.commitSha.slice(0, 7)}
                  </p>
                </div>
                <div className="space-y-1 text-xs text-muted-foreground tabular-nums">
                  <p>
                    {expected === null ? `${reported} reported` : `${reported} / ${expected} reported`} ·{" "}
                    {runFailureSummary(run.counters)}
                  </p>
                  {expected !== null && (
                    <progress
                      aria-label={`Results reported for run ${run.runNumber}`}
                      className="block h-2 w-full"
                      value={Math.min(reported, expected)}
                      max={expected}
                    />
                  )}
                </div>
                <Link
                  aria-label={`Open live run ${run.runNumber}`}
                  className="w-fit text-sm font-medium text-primary-link hover:underline"
                  href={runDashboardPath(orgSlug, projectSlug, run.runNumber)}
                >
                  Open
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
