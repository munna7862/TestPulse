"use client";

import { useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Skeleton,
  StatusBadge,
} from "@testpulse/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { ApiClientError } from "../lib/api-client";
import { useProjectRunRealtime } from "../lib/use-project-run-realtime";
import { LivePollingNotice } from "./LivePollingNotice";
import {
  isReversedRunRange,
  listProjectRuns,
  readRunFilters,
  reportedRunCount,
  runDashboardPath,
  runFilterSearch,
  runStatusBadge,
  type ProjectRun,
  type RunFilters,
} from "../lib/runs";

const statusOptions = [
  ["", "All statuses"],
  ["running", "In progress"],
  ["passed", "Passed"],
  ["failed", "Failed"],
  ["cancelled", "Cancelled"],
  ["timed_out", "Timed out"],
] as const;

const startedTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function RunListLoading() {
  return (
    <div role="status" aria-label="Loading test runs" className="space-y-3">
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

function RunFilterForm({ filters, apply }: { filters: RunFilters; apply: (search: string) => void }) {
  const statusId = useId();
  const dateHintId = useId();
  const source = runFilterSearch(filters);
  const makeDraft = () => ({
    source,
    values: { ...filters, status: filters.status.toLowerCase() },
    invalidRange: isReversedRunRange(filters),
  });
  const [draft, setDraft] = useState(makeDraft);
  if (draft.source !== source) setDraft(makeDraft());

  function change(field: keyof RunFilters, value: string) {
    setDraft((current) => ({ ...current, values: { ...current.values, [field]: value } }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = readRunFilters(new URLSearchParams(draft.values));
    const reversed = isReversedRunRange(next);
    setDraft((current) => ({ ...current, invalidRange: reversed }));
    if (!reversed) apply(runFilterSearch(next));
  }

  function clear() {
    setDraft({ source, values: { status: "", branch: "", from: "", to: "" }, invalidRange: false });
    if (source) apply("");
  }

  return (
    <form aria-label="Run filters" onSubmit={submit} className="rounded-lg border border-border bg-card p-4">
      <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1.5fr_1fr_1fr_auto]">
        <div className="space-y-1.5">
          <label htmlFor={statusId} className="block text-sm font-medium">
            Status
          </label>
          <select
            id={statusId}
            name="status"
            value={draft.values.status}
            onChange={(event) => change("status", event.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {statusOptions.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <Input
          name="branch"
          label="Branch"
          placeholder="All branches"
          maxLength={255}
          value={draft.values.branch}
          onChange={(event) => change("branch", event.target.value)}
          className="transition-shadow"
        />
        <Input
          type="date"
          name="from"
          label="From"
          aria-describedby={dateHintId}
          value={draft.values.from}
          onChange={(event) => change("from", event.target.value)}
          className="transition-shadow"
        />
        <Input
          type="date"
          name="to"
          label="To"
          aria-describedby={dateHintId}
          value={draft.values.to}
          onChange={(event) => change("to", event.target.value)}
          className="transition-shadow"
        />
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-1">
          <Button type="submit" size="sm">
            Apply filters
          </Button>
          <Button type="button" variant="ghost" size="sm" className="transition-none" onClick={clear}>
            Clear filters
          </Button>
        </div>
      </div>
      <p id={dateHintId} className="mt-2 text-xs text-muted-foreground">
        Date filters use UTC.
      </p>
      {draft.invalidRange && (
        <p role="alert" className="mt-2 text-sm font-medium text-destructive">
          The end date must be on or after the start date.
        </p>
      )}
    </form>
  );
}

function RunRow({ run, href }: { run: ProjectRun; href: string }) {
  return (
    <li className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] sm:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">
            <Link href={href} className="text-primary-link hover:underline">
              Run #{run.runNumber}
            </Link>
          </h3>
          <StatusBadge {...runStatusBadge(run.status)} size="sm" />
        </div>
        <p className="mt-1 truncate font-mono text-xs text-muted-foreground" title={run.branch}>
          {run.branch}
        </p>
      </div>
      <div>
        <p className="text-sm font-medium tabular-nums">{reportedRunCount(run)}</p>
        <p className="mt-1 text-xs text-muted-foreground tabular-nums">
          {run.counters.passed} passed · {run.counters.failed} failed · {run.counters.flaky} flaky ·{" "}
          {run.counters.skipped} skipped
        </p>
      </div>
      <time dateTime={run.startedAt} className="text-xs text-muted-foreground sm:text-right">
        {startedTime.format(new Date(run.startedAt))} UTC
      </time>
    </li>
  );
}

export function ProjectRunList({
  projectId,
  orgSlug,
  projectSlug,
}: {
  projectId: string;
  orgSlug: string;
  projectSlug: string;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const queryClient = useQueryClient();
  const filters = readRunFilters(search);
  const filterKey = runFilterSearch(filters);
  const invalidRange = isReversedRunRange(filters);
  const projectKey = ["projects", projectId, "runs"];
  const queryKey = [...projectKey, filterKey];
  const runs = useInfiniteQuery({
    queryKey,
    queryFn: async ({ pageParam, signal }) => {
      try {
        return await listProjectRuns(projectId, filters, pageParam, signal);
      } catch (error) {
        if (!signal.aborted && error instanceof ApiClientError && [401, 403, 404].includes(error.status)) {
          queryClient.removeQueries({ queryKey: projectKey, type: "inactive" });
          queryClient.setQueryData<InfiniteData<Awaited<ReturnType<typeof listProjectRuns>>>>(
            queryKey,
            (cached) => cached && { pages: [], pageParams: [] },
          );
        }
        throw error;
      }
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.meta.cursor,
    enabled: !invalidRange,
    retry: false,
  });
  const accessLost = runs.error instanceof ApiClientError && [401, 403, 404].includes(runs.error.status);
  const polling = useProjectRunRealtime(accessLost || invalidRange ? undefined : projectId);
  const pages = runs.data?.pages ?? [];
  const items = pages.flatMap((page) => page.data);

  return (
    <div className="space-y-4">
      <RunFilterForm
        filters={filters}
        apply={(next) => router.push(next ? `/runs?${next}` : "/runs", { scroll: false })}
      />
      {polling && <LivePollingNotice />}
      {!invalidRange && runs.isFetching && pages.length === 0 && !runs.isError && <RunListLoading />}
      {runs.isError && pages.length === 0 && (
        <Card>
          <CardHeader>
            <CardTitle as="h2" className="text-base">
              Runs unavailable
            </CardTitle>
            <CardDescription>We couldn’t load this project’s runs.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void runs.refetch();
              }}
            >
              Retry
            </Button>
          </CardContent>
        </Card>
      )}
      {pages.length > 0 && items.length === 0 && (
        <EmptyState
          title={filterKey ? "No matching test runs" : "No test runs recorded"}
          description={
            filterKey
              ? "Clear or adjust the filters to see more runs."
              : "Connect the Playwright reporter to send CI results to this project."
          }
        />
      )}
      {items.length > 0 && (
        <section
          aria-labelledby="project-run-list-heading"
          className="overflow-hidden rounded-lg border border-border bg-card"
        >
          <h2 id="project-run-list-heading" className="border-b border-border px-4 py-3 text-sm font-semibold">
            Recent runs
          </h2>
          <ul className="divide-y divide-border">
            {items.map((run) => (
              <RunRow key={run.id} run={run} href={runDashboardPath(orgSlug, projectSlug, run.runNumber)} />
            ))}
          </ul>
          {runs.hasNextPage && (
            <div className="space-y-2 border-t border-border px-4 py-3">
              {runs.isFetchNextPageError && (
                <p role="alert" className="text-sm text-destructive">
                  Couldn’t load more runs. Try again.
                </p>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={runs.isFetching}
                onClick={() => {
                  void runs.fetchNextPage();
                }}
              >
                {runs.isFetchingNextPage ? "Loading more runs…" : "Load more runs"}
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
