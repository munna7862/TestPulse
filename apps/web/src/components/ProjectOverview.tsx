"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@testpulse/ui";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import {
  analyticsDashboardPath,
  analyticsWindow,
  fetchDailyAnalytics,
  fetchLeaderboards,
  formatRate,
} from "../lib/analytics";
import { flakyTestsDashboardPath } from "../lib/flaky-tests";
import { OVERVIEW_PERIOD_DAYS, passRateComparison, splitPeriods } from "../lib/project-overview";
import { quarantineDashboardPath } from "../lib/quarantines";
import { isRunAccessError, resolveRunProject } from "../lib/run-detail";
import { testCaseDashboardPath } from "../lib/test-case-detail";
import { QuarantineHealth } from "./QuarantineHealth";

const link = "font-medium text-primary-link hover:underline";
const queryOptions = { retry: false, gcTime: 0 } as const;
const card = "space-y-2 rounded-lg border border-border bg-card p-4";
type Slugs = { orgSlug: string; projectSlug: string };
type Workspace = NonNullable<Awaited<ReturnType<typeof resolveRunProject>>>;

function Unavailable({ retry }: { retry?: () => void }) {
  return (
    <div className="space-y-2">
      <p role="alert">This project is unavailable or you no longer have access.</p>
      {retry && (
        <Button type="button" variant="outline" size="sm" onClick={retry}>
          Check access again
        </Button>
      )}
    </div>
  );
}

function CardError({ what, retry }: { what: string; retry: () => void }) {
  return (
    <div className="space-y-2">
      <p className="text-sm text-destructive">Couldn’t load {what}.</p>
      <Button type="button" variant="outline" size="sm" onClick={retry}>
        Retry {what}
      </Button>
    </div>
  );
}

function PassRateCard({ projectId, scope, deny }: { projectId: string; scope: string; deny: () => void }) {
  const heading = useId();
  const span = useMemo(() => analyticsWindow(OVERVIEW_PERIOD_DAYS * 2, new Date()), []);
  const daily = useQuery({
    ...queryOptions,
    queryKey: ["overview-daily", scope, projectId, span],
    queryFn: async ({ signal }) => {
      try {
        return await fetchDailyAnalytics(projectId, span, "", signal);
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) deny();
        throw error;
      }
    },
  });
  const periods = daily.data ? splitPeriods(daily.data.data.days, span.to) : null;
  return (
    <section aria-labelledby={heading} className={card}>
      <h2 id={heading} className="text-lg font-semibold">
        Pass rate, last 7 days
      </h2>
      {daily.isPending ? (
        <p role="status" className="text-sm">
          Loading pass rate…
        </p>
      ) : daily.isError || !periods ? (
        <CardError what="pass rate" retry={() => void daily.refetch()} />
      ) : (
        <>
          <dl className="grid grid-cols-3 gap-x-4 gap-y-2 text-sm">
            {[
              ["Test pass rate", formatRate(periods.current.testPassRate)],
              ["Run pass rate", formatRate(periods.current.runPassRate)],
              ["Finished runs", String(periods.current.runCount)],
            ].map(([term, value]) => (
              <div key={term}>
                <dt className="text-muted-foreground">{term}</dt>
                <dd className="text-base font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-muted-foreground">
            {passRateComparison(periods.current, periods.previous)} All branches, UTC days up to {span.to}.
          </p>
        </>
      )}
    </section>
  );
}

function FlakiestCard({
  projectId,
  scope,
  deny,
  ...slugs
}: Slugs & { projectId: string; scope: string; deny: () => void }) {
  const heading = useId();
  const span = useMemo(() => analyticsWindow(30, new Date()), []);
  const leaders = useQuery({
    ...queryOptions,
    queryKey: ["overview-flakiest", scope, projectId, span],
    queryFn: async ({ signal }) => {
      try {
        return await fetchLeaderboards(projectId, span, signal);
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) deny();
        throw error;
      }
    },
  });
  const flakiest = leaders.data?.data.flakiest.slice(0, 5) ?? [];
  return (
    <section aria-labelledby={heading} className={card}>
      <h2 id={heading} className="text-lg font-semibold">
        Flakiest tests, last 30 days
      </h2>
      {leaders.isPending ? (
        <p role="status" className="text-sm">
          Loading flakiest tests…
        </p>
      ) : leaders.isError ? (
        <CardError what="flakiest tests" retry={() => void leaders.refetch()} />
      ) : flakiest.length === 0 ? (
        <p className="text-sm text-muted-foreground">No flaky results in the last 30 days.</p>
      ) : (
        <ol className="space-y-1 text-sm">
          {flakiest.map((row) => {
            const href = testCaseDashboardPath(slugs.orgSlug, slugs.projectSlug, row.testCaseId);
            return (
              <li key={row.testCaseId}>
                <span className="mr-2 font-semibold">{row.rank}.</span>
                {href ? (
                  <Link className={`${link} break-all`} prefetch={false} href={href}>
                    {row.title}
                  </Link>
                ) : (
                  <span className="break-all">{row.title}</span>
                )}
                <span className="text-muted-foreground">
                  {" "}
                  · {row.flakyCount} flaky of {row.resultCount}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function Overview({ workspace, deny, ...slugs }: Slugs & { workspace: Workspace; deny: () => void }) {
  const scope = useId();
  const projectId = workspace.project.id;
  return (
    <>
      <nav aria-label="Project views" className="flex flex-wrap gap-4 text-sm">
        <Link className={link} href="/runs" prefetch={false}>
          Test runs
        </Link>
        <Link className={link} href={analyticsDashboardPath(slugs.orgSlug, slugs.projectSlug)} prefetch={false}>
          Analytics
        </Link>
        <Link className={link} href={quarantineDashboardPath(slugs.orgSlug, slugs.projectSlug)} prefetch={false}>
          Quarantines
        </Link>
        <Link className={link} href={flakyTestsDashboardPath(slugs.orgSlug, slugs.projectSlug)} prefetch={false}>
          Flaky tests
        </Link>
      </nav>
      <div className="grid gap-4 lg:grid-cols-2">
        <PassRateCard projectId={projectId} scope={scope} deny={deny} />
        <FlakiestCard projectId={projectId} scope={scope} deny={deny} {...slugs} />
      </div>
      <QuarantineHealth scope={scope} projectId={projectId} deny={deny} />
    </>
  );
}

/** The project's home: pass rate, flakiest tests and quarantine health at a glance (FR-DASH-05). */
export function ProjectOverview({ orgSlug, projectSlug }: Slugs) {
  const scope = useId();
  const [denied, setDenied] = useState(false);
  const lookup = useQuery({
    ...queryOptions,
    queryKey: ["overview-workspace", scope, orgSlug, projectSlug],
    queryFn: ({ signal }) => resolveRunProject(orgSlug, projectSlug, signal),
  });
  const retryAccess = () => {
    setDenied(false);
    void lookup.refetch();
  };
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{lookup.data?.project.name ?? "Project overview"}</h1>
      {lookup.isPending ? (
        <p role="status">Loading project…</p>
      ) : denied || isRunAccessError(lookup.error) ? (
        <Unavailable retry={retryAccess} />
      ) : lookup.isError ? (
        <CardError what="the project" retry={() => void lookup.refetch()} />
      ) : lookup.data ? (
        <Overview orgSlug={orgSlug} projectSlug={projectSlug} workspace={lookup.data} deny={() => setDenied(true)} />
      ) : (
        <Unavailable />
      )}
    </div>
  );
}
