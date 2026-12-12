"use client";

import { useQuery } from "@tanstack/react-query";
import type {
  AnalyticsBranchResponse,
  AnalyticsDailyPoint,
  AnalyticsMttrResponse,
  LeaderboardEntry,
} from "@testpulse/shared";
import {
  Button,
  Input,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@testpulse/ui";
import Link from "next/link";
import { type FormEvent, useId, useMemo, useState } from "react";
import {
  ANALYTICS_RANGES,
  type AnalyticsRange,
  analyticsWindow,
  barHeights,
  type BranchPair,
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
} from "../lib/analytics";
import { isRunAccessError, resolveRunProject } from "../lib/run-detail";
import { AnalyticsExport } from "./AnalyticsExport";
import { testCaseDashboardPath } from "../lib/test-case-detail";

const link = "font-medium text-primary-link hover:underline";
const queryOptions = { retry: false, gcTime: 0 } as const;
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

function LoadError({ what, retry }: { what: string; retry: () => void }) {
  return (
    <div className="space-y-2">
      <p role="alert">Couldn’t load {what}.</p>
      <Button type="button" variant="outline" size="sm" onClick={retry}>
        Retry
      </Button>
    </div>
  );
}

/** A plain SVG bar chart: one bar per day, days without data left blank. The data table below is the text alternative. */
function DailyBars({ label, values, summary }: { label: string; values: (number | null)[]; summary: string }) {
  const heights = barHeights(values);
  const width = Math.max(heights.length, 1) * 10;
  return (
    <figure className="space-y-1">
      <figcaption className="text-sm font-medium">{label}</figcaption>
      <svg
        role="img"
        aria-label={`${label}: ${summary}`}
        viewBox={`0 0 ${width} 100`}
        preserveAspectRatio="none"
        className="h-28 w-full rounded-md border border-border bg-card text-primary"
      >
        {heights.map((height, index) =>
          height === null ? null : (
            <rect
              key={index}
              x={index * 10 + 1.5}
              width={7}
              y={100 - Math.max(height * 96, height > 0 ? 2 : 0)}
              height={Math.max(height * 96, height > 0 ? 2 : 0)}
              fill="currentColor"
            />
          ),
        )}
      </svg>
    </figure>
  );
}

function average(values: (number | null)[]): number | null {
  const present = values.filter((value): value is number => value !== null);
  return present.length ? present.reduce((sum, value) => sum + value, 0) / present.length : null;
}

function Trends({ days }: { days: AnalyticsDailyPoint[] }) {
  const passRates = days.map((day) => day.testPassRate);
  const durations = days.map((day) => day.avgRunDurationMs);
  const runs = days.reduce((sum, day) => sum + day.runCount, 0);
  if (runs === 0) return <p role="status">No finished runs in this range yet.</p>;
  const meanDuration = average(durations);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <DailyBars
          label="Test pass rate per day"
          values={passRates}
          summary={`average ${formatRate(average(passRates))} over ${days.length} days`}
        />
        <DailyBars
          label="Average run duration per day"
          values={durations}
          summary={`average ${formatDuration(meanDuration === null ? null : Math.round(meanDuration))} over ${days.length} days`}
        />
      </div>
      <details>
        <summary className="cursor-pointer text-sm font-medium">Show the numbers as a table</summary>
        <Table>
          <TableCaption>Daily runs, pass rates and durations (UTC days)</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Day</TableHead>
              <TableHead scope="col">Runs</TableHead>
              <TableHead scope="col">Run pass rate</TableHead>
              <TableHead scope="col">Test pass rate</TableHead>
              <TableHead scope="col">Flaky results</TableHead>
              <TableHead scope="col">Avg duration</TableHead>
              <TableHead scope="col">p95 duration</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {days.map((day) => (
              <TableRow key={day.date}>
                <TableCell>
                  <time dateTime={day.date}>{day.date}</time>
                </TableCell>
                <TableCell>{day.runCount}</TableCell>
                <TableCell>{formatRate(day.runPassRate)}</TableCell>
                <TableCell>{formatRate(day.testPassRate)}</TableCell>
                <TableCell>{day.flakyResultCount}</TableCell>
                <TableCell>{formatDuration(day.avgRunDurationMs)}</TableCell>
                <TableCell>{formatDuration(day.p95RunDurationMs)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </details>
    </div>
  );
}

const boards = [
  {
    key: "failing",
    title: "Top failing",
    empty: "No failures in this range.",
    detail: (row: LeaderboardEntry) =>
      `${row.failedCount} of ${row.resultCount} failed (${formatRate(row.failureRate)})`,
  },
  {
    key: "slowest",
    title: "Slowest",
    empty: "No timed results in this range.",
    detail: (row: LeaderboardEntry) => `Average ${formatDuration(row.avgDurationMs)} over ${row.resultCount} results`,
  },
  {
    key: "flakiest",
    title: "Flakiest",
    empty: "No flaky results in this range.",
    detail: (row: LeaderboardEntry) => `${row.flakyCount} flaky of ${row.resultCount} · score ${row.flakyScore}/100`,
  },
] as const;

function Leaderboards({
  orgSlug,
  projectSlug,
  data,
}: Slugs & { data: Record<(typeof boards)[number]["key"], LeaderboardEntry[]> }) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {boards.map((board) => (
        <section key={board.key} aria-label={`${board.title} tests`} className="space-y-2">
          <h3 className="font-semibold">{board.title}</h3>
          {data[board.key].length === 0 ? (
            <p className="text-sm text-muted-foreground">{board.empty}</p>
          ) : (
            <ol className="space-y-2">
              {data[board.key].map((row) => {
                const href = testCaseDashboardPath(orgSlug, projectSlug, row.testCaseId);
                return (
                  <li key={row.testCaseId} className="rounded-lg border border-border bg-card p-3 text-sm">
                    <span className="mr-2 font-semibold">{row.rank}.</span>
                    {href ? (
                      <Link className={`${link} break-all`} prefetch={false} href={href}>
                        {row.title}
                      </Link>
                    ) : (
                      <span className="break-all">{row.title}</span>
                    )}
                    <p className="mt-1 text-muted-foreground">{board.detail(row)}</p>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      ))}
    </div>
  );
}

function Resolution({ data }: { data: AnalyticsMttrResponse["data"] }) {
  if (data.resolvedCount === 0 && data.dismissedCount === 0) {
    return <p role="status">No quarantines were closed in this range.</p>;
  }
  const dismissed = data.dismissedCount === 1 ? "1 was dismissed" : `${data.dismissedCount} were dismissed`;
  return (
    <div className="space-y-4">
      <p className="text-sm">
        {data.resolvedCount === 1 ? "1 quarantine was resolved" : `${data.resolvedCount} quarantines were resolved`}
        {data.resolvedCount > 0
          ? `, in ${formatResolution(data.meanResolutionMs)} on average (median ${formatResolution(data.medianResolutionMs)})`
          : ""}
        , and {dismissed}.
      </p>
      <DailyBars
        label="Average resolution time per week"
        values={data.weeks.map((week) => week.meanResolutionMs)}
        summary={`${data.weeks.length} weeks with closed quarantines, average ${formatResolution(data.meanResolutionMs)}`}
      />
      <details>
        <summary className="cursor-pointer text-sm font-medium">Show the weeks as a table</summary>
        <Table>
          <TableCaption>Quarantines closed per week (weeks start on Monday, UTC)</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Week of</TableHead>
              <TableHead scope="col">Resolved</TableHead>
              <TableHead scope="col">Average</TableHead>
              <TableHead scope="col">Median</TableHead>
              <TableHead scope="col">Dismissed</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.weeks.map((week) => (
              <TableRow key={week.weekStart}>
                <TableCell>
                  <time dateTime={week.weekStart}>{week.weekStart}</time>
                </TableCell>
                <TableCell>{week.resolvedCount}</TableCell>
                <TableCell>{formatResolution(week.meanResolutionMs)}</TableCell>
                <TableCell>{formatResolution(week.medianResolutionMs)}</TableCell>
                <TableCell>{week.dismissedCount}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </details>
    </div>
  );
}

function BranchTable({ data }: { data: AnalyticsBranchResponse["data"] }) {
  const { base, compare, difference } = data;
  const rows: Array<[string, string, string, string]> = [
    ["Runs", String(base.runCount), String(compare.runCount), "—"],
    [
      "Run pass rate",
      formatRate(base.runPassRate),
      formatRate(compare.runPassRate),
      formatRateChange(difference.runPassRate),
    ],
    [
      "Test pass rate",
      formatRate(base.testPassRate),
      formatRate(compare.testPassRate),
      formatRateChange(difference.testPassRate),
    ],
    ["Flaky results", String(base.flakyResultCount), String(compare.flakyResultCount), "—"],
    [
      "Average run duration",
      formatDuration(base.avgRunDurationMs),
      formatDuration(compare.avgRunDurationMs),
      formatDurationChange(difference.avgRunDurationMs),
    ],
  ];
  return (
    <Table>
      <TableCaption>
        {compare.branch} compared with {base.branch}; the change is {compare.branch} minus {base.branch}
      </TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Measure</TableHead>
          <TableHead scope="col" className="break-all">
            {base.branch}
          </TableHead>
          <TableHead scope="col" className="break-all">
            {compare.branch}
          </TableHead>
          <TableHead scope="col">Change</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(([measure, ...cells]) => (
          <TableRow key={measure}>
            <TableHead scope="row">{measure}</TableHead>
            {cells.map((cell, index) => (
              <TableCell key={index}>{cell}</TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function BranchComparison({
  projectId,
  defaultBranch,
  span,
}: {
  projectId: string;
  defaultBranch: string;
  span: { from: string; to: string };
}) {
  const scope = useId();
  const [draft, setDraft] = useState<BranchPair>({ base: defaultBranch, compare: "" });
  const [pair, setPair] = useState<BranchPair | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const comparison = useQuery({
    ...queryOptions,
    queryKey: ["analytics-branches", scope, projectId, span, pair],
    enabled: pair !== null,
    queryFn: ({ signal }) => fetchBranchComparison(projectId, span, pair ?? draft, signal),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = { base: draft.base.trim(), compare: draft.compare.trim() };
    const why = branchPairProblem(next);
    setProblem(why);
    setPair(why ? null : next);
  }

  return (
    <div className="space-y-3">
      <form aria-label="Branches to compare" onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <Input
          name="base"
          label="Base branch"
          maxLength={255}
          value={draft.base}
          onChange={(event) => setDraft({ ...draft, base: event.target.value })}
        />
        <Input
          name="compare"
          label="Compare branch"
          maxLength={255}
          value={draft.compare}
          onChange={(event) => setDraft({ ...draft, compare: event.target.value })}
        />
        <Button type="submit" size="sm" variant="outline">
          Compare
        </Button>
      </form>
      {problem ? (
        <p role="alert" className="text-sm">
          {problem}
        </p>
      ) : pair === null ? (
        <p className="text-sm text-muted-foreground">
          Enter a second branch to compare it with {draft.base || "the base"}.
        </p>
      ) : comparison.isPending ? (
        <p role="status">Comparing branches…</p>
      ) : comparison.isError ? (
        <LoadError what="the branch comparison" retry={() => void comparison.refetch()} />
      ) : (
        <BranchTable data={comparison.data.data} />
      )}
    </div>
  );
}

function Dashboard({ orgSlug, projectSlug, workspace, retry }: Slugs & { workspace: Workspace; retry: () => void }) {
  const scope = useId();
  const [range, setRange] = useState<AnalyticsRange>(30);
  const [branchDraft, setBranchDraft] = useState("");
  const [branch, setBranch] = useState("");
  const projectId = workspace.project.id;
  const span = useMemo(() => analyticsWindow(range, new Date()), [range]);
  const daily = useQuery({
    ...queryOptions,
    queryKey: ["analytics-daily", scope, projectId, span, branch],
    queryFn: ({ signal }) => fetchDailyAnalytics(projectId, span, branch, signal),
  });
  const leaders = useQuery({
    ...queryOptions,
    queryKey: ["analytics-leaderboards", scope, projectId, span],
    queryFn: ({ signal }) => fetchLeaderboards(projectId, span, signal),
  });
  const mttr = useQuery({
    ...queryOptions,
    queryKey: ["analytics-mttr", scope, projectId, span],
    queryFn: ({ signal }) => fetchMttr(projectId, span, signal),
  });
  if (isRunAccessError(daily.error) || isRunAccessError(leaders.error) || isRunAccessError(mttr.error)) {
    return <Unavailable retry={retry} />;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBranch(branchDraft.trim());
  }

  return (
    <>
      <p className="break-words text-sm text-muted-foreground">
        {workspace.org.name} / {workspace.project.name} · <time dateTime={span.from}>{span.from}</time> to{" "}
        <time dateTime={span.to}>{span.to}</time> (UTC)
      </p>
      <div className="flex flex-wrap items-end gap-4">
        <div role="group" aria-label="Date range" className="flex gap-2">
          {ANALYTICS_RANGES.map((days) => (
            <Button
              key={days}
              type="button"
              size="sm"
              variant={range === days ? "default" : "outline"}
              aria-pressed={range === days}
              onClick={() => setRange(days)}
            >
              Last {days} days
            </Button>
          ))}
        </div>
        <form aria-label="Branch filter" onSubmit={submit} className="flex items-end gap-2">
          <Input
            name="branch"
            label="Branch for trends"
            placeholder="All branches"
            maxLength={255}
            value={branchDraft}
            onChange={(event) => setBranchDraft(event.target.value)}
          />
          <Button type="submit" size="sm" variant="outline">
            Apply
          </Button>
        </form>
      </div>

      <section aria-labelledby={`${scope}-trends`} className="space-y-3">
        <h2 id={`${scope}-trends`} className="text-lg font-semibold">
          Trends{branch ? ` on ${branch}` : ""}
        </h2>
        {daily.isPending ? (
          <p role="status">Loading trends…</p>
        ) : daily.isError ? (
          <LoadError what="trends" retry={() => void daily.refetch()} />
        ) : (
          <Trends days={daily.data.data.days} />
        )}
      </section>

      <section aria-labelledby={`${scope}-leaders`} className="space-y-3">
        <h2 id={`${scope}-leaders`} className="text-lg font-semibold">
          Leaderboards (all branches)
        </h2>
        {leaders.isPending ? (
          <p role="status">Loading leaderboards…</p>
        ) : leaders.isError ? (
          <LoadError what="leaderboards" retry={() => void leaders.refetch()} />
        ) : (
          <Leaderboards orgSlug={orgSlug} projectSlug={projectSlug} data={leaders.data.data} />
        )}
      </section>

      <section aria-labelledby={`${scope}-mttr`} className="space-y-3">
        <h2 id={`${scope}-mttr`} className="text-lg font-semibold">
          Quarantine resolution time
        </h2>
        {mttr.isPending ? (
          <p role="status">Loading resolution times…</p>
        ) : mttr.isError ? (
          <LoadError what="resolution times" retry={() => void mttr.refetch()} />
        ) : (
          <Resolution data={mttr.data.data} />
        )}
      </section>

      <section aria-labelledby={`${scope}-branches`} className="space-y-3">
        <h2 id={`${scope}-branches`} className="text-lg font-semibold">
          Compare branches
        </h2>
        <BranchComparison projectId={projectId} defaultBranch={workspace.project.defaultBranch} span={span} />
      </section>

      <section aria-labelledby={`${scope}-export`} className="space-y-3">
        <h2 id={`${scope}-export`} className="text-lg font-semibold">
          Export
        </h2>
        <AnalyticsExport projectId={projectId} span={span} branch={branch} />
      </section>
    </>
  );
}

export function ProjectAnalytics({ orgSlug, projectSlug }: Slugs) {
  const scope = useId();
  const [attempt, setAttempt] = useState(0);
  const lookup = useQuery({
    ...queryOptions,
    queryKey: ["analytics-workspace", scope, orgSlug, projectSlug],
    queryFn: ({ signal }) => resolveRunProject(orgSlug, projectSlug, signal),
  });
  return (
    <div className="space-y-6">
      <Link href="/runs" className={link}>
        Back to Test Runs
      </Link>
      <h1 className="text-2xl font-bold tracking-tight">Analytics</h1>
      {lookup.isPending ? (
        <p role="status">Loading project…</p>
      ) : isRunAccessError(lookup.error) ? (
        <Unavailable />
      ) : lookup.isError ? (
        <LoadError what="the project" retry={() => void lookup.refetch()} />
      ) : lookup.data ? (
        <Dashboard
          key={JSON.stringify([lookup.data.project.id, attempt])}
          orgSlug={orgSlug}
          projectSlug={projectSlug}
          workspace={lookup.data}
          retry={() => setAttempt((value) => value + 1)}
        />
      ) : (
        <Unavailable />
      )}
    </div>
  );
}
