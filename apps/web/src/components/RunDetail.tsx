"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { resultWindow } from "../lib/result-window";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Skeleton,
  StatusBadge,
} from "@testpulse/ui";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createAnnouncementScheduler, runAnnouncement } from "../lib/run-announcement";
import { failureText, isRunAccessError, readRunNumber, resolveRunProject } from "../lib/run-detail";
import {
  getProjectRun,
  getRunResult,
  listRunResults,
  reportedRunCount,
  runFailureSummary,
  runStatusBadge,
  type ProjectRun,
  type RunResult,
} from "../lib/runs";
import { testCaseDashboardPath } from "../lib/test-case-detail";
import { useProjectRunRealtime } from "../lib/use-project-run-realtime";
import { LivePollingNotice } from "./LivePollingNotice";

import { FlakyBadge } from "./FlakyBadge";

const options = { retry: false, gcTime: 0 } as const;

function Loading({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label}>
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

/**
 * Screen-reader progress for the live run view: at most one update every 10 seconds while the run is going,
 * and the outcome as soon as it finishes (FR-UX-04).
 */
function RunProgressAnnouncer({ run }: { run: ProjectRun }) {
  const [said, setSaid] = useState("");
  const scheduler = useRef<ReturnType<typeof createAnnouncementScheduler> | null>(null);
  useEffect(() => {
    const current = createAnnouncementScheduler({
      now: () => Date.now(),
      announce: setSaid,
      setTimer: (callback, delay) => window.setTimeout(callback, delay),
      clearTimer: (timer) => window.clearTimeout(timer as number),
    });
    scheduler.current = current;
    return () => current.dispose();
  }, []);
  const text = runAnnouncement(run);
  const final = run.status !== "RUNNING";
  useEffect(() => {
    scheduler.current?.update(text, final);
  }, [text, final]);
  return (
    <p role="status" aria-live="polite" className="sr-only" data-testid="run-progress-announcement">
      {said}
    </p>
  );
}

function Unavailable({ retry }: { retry?: () => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1" className="text-xl">
          Run unavailable
        </CardTitle>
        <CardDescription>This run could not be loaded. It may not exist or you may not have access.</CardDescription>
      </CardHeader>
      {retry && (
        <CardContent>
          <Button variant="outline" size="sm" onClick={retry}>
            Retry
          </Button>
        </CardContent>
      )}
    </Card>
  );
}

const resultBadges = { FAILED: "failed", PASSED: "passed", SKIPPED: "skipped", FLAKY: "flaky" } as const;

function FailureDetails({
  scope,
  projectId,
  result,
  onAccessLost,
}: {
  scope: string;
  projectId: string;
  result: RunResult;
  onAccessLost: () => void;
}) {
  const [copyStatus, setCopyStatus] = useState("");
  const detail = useQuery({
    ...options,
    queryKey: ["run-detail", scope, "failure", projectId, result.runId, result.id],
    queryFn: async ({ signal }) => {
      try {
        const data = await getRunResult(projectId, result.runId, result.id, signal);
        if (data.id !== result.id || data.runId !== result.runId) throw new Error("Mismatched result");
        return data;
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) onAccessLost();
        throw error;
      }
    },
  });

  if (detail.isPending)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading error details…
      </p>
    );
  if (detail.isError) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">
          Couldn’t load error details.
        </p>
        <Button variant="outline" size="sm" onClick={() => void detail.refetch()}>
          Retry
        </Button>
      </div>
    );
  }

  const { message, stack } = failureText(detail.data.errorMessage, detail.data.stackTrace);
  const copyText = [message, stack].filter(Boolean).join("\n\n");
  if (!copyText) return <p className="text-sm text-muted-foreground">No error details recorded.</p>;

  async function copy() {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopyStatus("Error details copied.");
    } catch {
      setCopyStatus("Couldn’t copy error details. You can select and copy the text.");
    }
  }

  return (
    <div className="space-y-2">
      {message && <pre className="whitespace-pre-wrap break-all rounded-md bg-muted p-3 text-xs">{message}</pre>}
      {stack && <pre className="whitespace-pre-wrap break-all rounded-md bg-muted p-3 text-xs">{stack}</pre>}
      <Button variant="outline" size="sm" onClick={() => void copy()}>
        Copy error details
      </Button>
      <span role="status" className="ml-2 text-sm text-muted-foreground">
        {copyStatus}
      </span>
    </div>
  );
}

function ResultRow({
  scope,
  projectId,
  result,
  testCaseHref,
  onAccessLost,
}: {
  scope: string;
  projectId: string;
  result: RunResult;
  testCaseHref: string | null;
  onAccessLost: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {testCaseHref ? (
          <Link
            href={testCaseHref}
            prefetch={false}
            className="break-all text-sm font-semibold text-primary-link hover:underline"
          >
            {result.title}
          </Link>
        ) : (
          <p className="break-all text-sm font-semibold">{result.title}</p>
        )}
        <StatusBadge
          status={resultBadges[result.status]}
          {...(result.status === "FLAKY" ? { label: "Passed on retry" } : {})}
          size="sm"
        />
        {result.status === "FAILED" && result.isQuarantined && (
          <StatusBadge status="quarantined" label="Known failure (quarantined)" size="sm" />
        )}
        <FlakyBadge state={result.flakyState} />
        {result.status === "FAILED" && (
          <Button
            variant="outline"
            size="sm"
            aria-expanded={expanded}
            aria-controls={panelId}
            aria-label={`${expanded ? "Hide" : "Show"} error for ${result.title}`}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Hide error" : "Show error"}
          </Button>
        )}
      </div>
      <p className="break-all text-xs text-muted-foreground">{result.filePath}</p>
      {result.status === "FAILED" && (
        <div id={panelId} hidden={!expanded}>
          {expanded && (
            <FailureDetails scope={scope} projectId={projectId} result={result} onAccessLost={onAccessLost} />
          )}
        </div>
      )}
    </div>
  );
}

function ResultList({
  rows,
  more,
  children,
}: {
  rows: RunResult[];
  more: boolean;
  children: (result: RunResult) => React.ReactNode;
}) {
  // TanStack Virtual reads changing layout through a stable instance.
  "use no memo";
  const viewport = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const [focused, setFocused] = useState<string>();
  const index = useMemo(() => (focused ? rows.findIndex((row) => row.id === focused) : -1), [rows, focused]);
  const large = rows.length > 100;
  const windowed = large && !all;
  // eslint-disable-next-line react-hooks/incompatible-library -- ResultList explicitly opts out of compiler memoization above.
  const virtualizer = useVirtualizer({
    count: rows.length,
    enabled: windowed,
    getScrollElement: () => viewport.current,
    getItemKey: useCallback((i: number) => rows[i]?.id ?? i, [rows]),
    estimateSize: () => 96,
    overscan: 5,
    rangeExtractor: (range) => resultWindow(range, index),
  });
  const items = windowed ? virtualizer.getVirtualItems() : rows.map((_, index) => ({ index, start: 0 }));
  return (
    <>
      {large && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
          <span>{rows.length} loaded</span>
          <Button variant="outline" size="sm" onClick={() => setAll(!all)}>
            {all ? "Use scrolling list" : "Show all loaded tests"}
          </Button>
        </div>
      )}
      <div ref={viewport} className={windowed ? "max-h-[60dvh] overflow-y-auto" : undefined}>
        <ul
          aria-labelledby="run-results-heading"
          className="relative divide-y divide-border"
          style={windowed ? { height: virtualizer.getTotalSize() } : undefined}
        >
          {items.map(({ index: i, start }) => {
            const row = rows[i];
            if (!row) return null;
            return (
              <li
                key={row.id}
                data-index={i}
                aria-posinset={i + 1}
                aria-setsize={more ? -1 : rows.length}
                onFocus={() => setFocused(row.id)}
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setFocused(undefined);
                }}
                ref={windowed ? virtualizer.measureElement : undefined}
                style={
                  windowed
                    ? { position: "absolute", width: "100%", top: 0, transform: `translateY(${start}px)` }
                    : undefined
                }
              >
                {children(row)}
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

function RunResults({
  orgSlug,
  projectSlug,
  scope,
  projectId,
  run,
  polling,
  onAccessLost,
}: {
  scope: string;
  projectId: string;
  run: ProjectRun;
  orgSlug: string;
  projectSlug: string;
  polling: boolean;
  onAccessLost: () => void;
}) {
  const [status, setStatus] = useState("");
  const results = useInfiniteQuery({
    ...options,
    queryKey: ["run-detail", scope, "snapshot", "results", projectId, run.id, status],
    queryFn: async ({ pageParam, signal }) => {
      try {
        const page = await listRunResults(projectId, run.id, pageParam, signal, status);
        if (page.data.some((item) => item.runId !== run.id)) throw new Error("Mismatched run results");
        return page;
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) onAccessLost();
        throw error;
      }
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.meta.cursor,
  });

  const loaded = useRef<HTMLParagraphElement>(null);
  const requestedBy = useRef<HTMLButtonElement | null>(null);
  const rows = useMemo(() => results.data?.pages.flatMap((page) => page.data) ?? [], [results.data]);
  useEffect(() => {
    const button = requestedBy.current;
    if (!button || results.isFetching) return;
    requestedBy.current = null;
    if (!button.isConnected || !results.isSuccess || !loaded.current) return;
    loaded.current.textContent = `${rows.length} test results loaded.`;
    if (button === document.activeElement) button.scrollIntoView({ block: "nearest" });
  }, [results.isFetching, results.isSuccess, rows]);
  return (
    <>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">Run #{run.runNumber}</h1>
          <StatusBadge {...runStatusBadge(run.status)} size="sm" />
        </div>
        <p className="break-all text-sm text-muted-foreground">{run.branch}</p>
        <p className="text-sm font-medium">{reportedRunCount(run)}</p>
        <p className="text-xs text-muted-foreground">
          {run.counters.passed} passed · {runFailureSummary(run.counters)} · {run.counters.flaky} flaky ·{" "}
          {run.counters.skipped} skipped
        </p>
        <RunProgressAnnouncer run={run} />
      </header>

      {polling && <LivePollingNotice />}
      <label className="flex items-center gap-2 text-sm">
        Result status
        <select
          className="rounded-md border border-border bg-background p-2"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="">All statuses</option>
          <option value="FAILED">Failed</option>
          <option value="PASSED">Passed</option>
          <option value="FLAKY">Passed on retry</option>
          <option value="SKIPPED">Skipped</option>
        </select>
      </label>
      {results.isPending && <Loading label="Loading test results" />}
      {results.isError && rows.length === 0 && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">
            Couldn’t load test results.
          </p>
          <Button variant="outline" size="sm" onClick={() => void results.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {results.isSuccess && rows.length === 0 && (
        <EmptyState
          title={status ? "No matching results" : "No test results yet"}
          description={status ? "Choose another result status." : "Results will appear here once they are reported."}
        />
      )}
      {rows.length > 0 && (
        <section
          aria-labelledby="run-results-heading"
          className="overflow-hidden rounded-lg border border-border bg-card"
        >
          <h2 id="run-results-heading" className="border-b border-border px-4 py-3 text-sm font-semibold">
            Test results
          </h2>
          <ResultList key={status} rows={rows} more={results.hasNextPage}>
            {(result) => (
              <ResultRow
                key={result.id}
                scope={scope}
                projectId={projectId}
                result={result}
                testCaseHref={testCaseDashboardPath(orgSlug, projectSlug, result.testCaseId)}
                onAccessLost={onAccessLost}
              />
            )}
          </ResultList>
          {results.isError && (
            <p role="alert" className="px-4 pt-3 text-sm text-destructive">
              Couldn’t load results. Try again.
            </p>
          )}
          {(results.hasNextPage || (results.data?.pages.length ?? 0) > 1) && (
            <div className="border-t border-border px-4 py-3">
              <Button
                variant="outline"
                size="sm"
                aria-disabled={results.isFetching || !results.hasNextPage}
                onClick={(event) => {
                  if (results.isFetching || !results.hasNextPage) return;
                  requestedBy.current = event.currentTarget;
                  void results.fetchNextPage({ cancelRefetch: false });
                }}
              >
                {results.isFetchingNextPage
                  ? "Loading more results…"
                  : results.hasNextPage
                    ? "Load more results"
                    : "All results loaded"}
              </Button>
              <p key={status} ref={loaded} role="status" aria-atomic="true" className="sr-only" />
            </div>
          )}
        </section>
      )}
    </>
  );
}

function RunLookup({
  orgSlug,
  projectSlug,
  number,
  retry,
}: {
  orgSlug: string;
  projectSlug: string;
  number: number;
  retry: () => void;
}) {
  const scope = useId();
  const [target, setTarget] = useState<{ projectId: string; runId: string }>();
  const [resultsDenied, setResultsDenied] = useState(false);
  const lookup = useQuery({
    ...options,
    queryKey: ["run-detail", scope, "snapshot", "summary", orgSlug, projectSlug, number],
    queryFn: async ({ signal }) => {
      const workspace = await resolveRunProject(orgSlug, projectSlug, signal);
      if (!workspace) return null;
      const run = await getProjectRun(workspace.project.id, number, signal);
      return run.projectId === workspace.project.id && run.runNumber === number
        ? { run, projectId: workspace.project.id }
        : null;
    },
  });
  const data = lookup.data;
  const accessLost = resultsDenied || (lookup.isError && isRunAccessError(lookup.error));
  // Remember only the subscription identity while revoked data is being cleared and reauthorized.
  if (data && !accessLost && (data.projectId !== target?.projectId || data.run.id !== target.runId)) {
    setTarget({ projectId: data.projectId, runId: data.run.id });
  }
  const canWatch = !accessLost && data !== null;
  const polling = useProjectRunRealtime(canWatch ? target?.projectId : undefined, scope, target?.runId);
  if (lookup.isPending) return <Loading label="Loading test run" />;
  if (accessLost || !data) return <Unavailable retry={retry} />;
  return (
    <RunResults
      key={data.run.id}
      scope={scope}
      orgSlug={orgSlug}
      projectSlug={projectSlug}
      {...data}
      polling={polling}
      onAccessLost={() => setResultsDenied(true)}
    />
  );
}

export function RunDetail({
  orgSlug,
  projectSlug,
  runNumber,
}: {
  orgSlug: string;
  projectSlug: string;
  runNumber: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const number = readRunNumber(runNumber);
  return (
    <div className="space-y-4">
      <Link href="/runs" className="text-sm font-medium text-primary-link hover:underline">
        Back to test runs
      </Link>
      {number === null ? (
        <Unavailable />
      ) : (
        <RunLookup key={attempt} {...{ orgSlug, projectSlug, number }} retry={() => setAttempt((value) => value + 1)} />
      )}
    </div>
  );
}
