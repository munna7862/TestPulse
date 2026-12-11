"use client";

import { useQuery } from "@tanstack/react-query";
import type { QuarantineStatus } from "@testpulse/shared";
import { Button } from "@testpulse/ui";
import Link from "next/link";
import { useId, useState } from "react";
import {
  listProjectQuarantines,
  quarantineDashboardPath,
  quarantineGroups,
  type QuarantineViewOptions,
} from "../lib/quarantines";
import { isRunAccessError, resolveRunProject } from "../lib/run-detail";
import { testCaseDashboardPath } from "../lib/test-case-detail";
import { quarantineStatusLabels } from "./quarantine-labels";
import { QuarantineViewFilters } from "./QuarantineViewFilters";

const l = "font-medium text-primary-link hover:underline";
const queryOptions = { retry: false, gcTime: 0 } as const;
type Slugs = { orgSlug: string; projectSlug: string };
type Workspace = NonNullable<Awaited<ReturnType<typeof resolveRunProject>>>;
type GroupProps = Slugs & {
  scope: string;
  projectId: string;
  status: QuarantineStatus;
  options: QuarantineViewOptions;
  deny: () => void;
};
type ViewProps = Slugs & { options: QuarantineViewOptions; retry: () => void };

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}

function Group({ orgSlug, projectSlug, scope, projectId, status, options, deny }: GroupProps) {
  const heading = useId();
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const cursor = cursors.at(-1) ?? null;
  const page = useQuery({
    ...queryOptions,
    queryKey: ["quarantines", scope, projectId, status, options, cursor],
    queryFn: async ({ signal }) => {
      try {
        return await listProjectQuarantines(projectId, status, cursor, signal, options);
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) deny();
        throw error;
      }
    },
  });
  const next = page.isSuccess ? page.data.meta.cursor : null;
  const label = quarantineStatusLabels[status];

  return (
    <section aria-labelledby={heading} className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-4">
      <h2 id={heading} className="text-lg font-semibold">
        {label}
      </h2>
      {page.isPending ? (
        <p role="status" className="text-sm">
          Loading quarantines…
        </p>
      ) : page.isError ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">
            Couldn’t load quarantines.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => void page.refetch()}>
            Retry
          </Button>
        </div>
      ) : page.data.data.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {cursor ? "No quarantines on this page." : `No ${label.toLowerCase()} quarantines.`}
        </p>
      ) : (
        <ul className="divide-y divide-border" aria-label={`${label} quarantines`}>
          {page.data.data.map((row) => {
            const href = testCaseDashboardPath(orgSlug, projectSlug, row.testCaseId);
            const title = row.testCaseTitle || "Untitled test case";
            return (
              <li key={row.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                {href ? (
                  <Link className={`${l} [overflow-wrap:anywhere]`} prefetch={false} href={href}>
                    {title}
                  </Link>
                ) : (
                  <span className="[overflow-wrap:anywhere]">{title}</span>
                )}
                <dl className="grid gap-x-2 gap-y-1 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="font-medium">Opened</dt>
                    <dd>
                      <Timestamp value={row.createdAt} />
                    </dd>
                  </div>
                  <div>
                    <dt className="font-medium">{row.closedAt ? "Closed" : "SLA due"}</dt>
                    <dd>
                      <Timestamp value={row.closedAt ?? row.slaDueAt} />
                    </dd>
                  </div>
                  <div>
                    <dt className="font-medium">Assignee</dt>
                    <dd className="[overflow-wrap:anywhere]">
                      {row.assigneeId ? `User ${row.assigneeId}` : "Unassigned"}
                    </dd>
                  </div>
                </dl>
                {(row.warnedAt || row.escalatedAt || row.overdueFlaggedAt) && (
                  <p className="text-sm">
                    SLA:{" "}
                    <span className="font-semibold">
                      {row.overdueFlaggedAt ? "Overdue" : row.escalatedAt ? "Escalated" : "Warning recorded"}
                    </span>
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {(cursors.length > 1 || next) && (
        <nav aria-label={`${label} quarantine pages`} className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={cursors.length < 2}
            onClick={() => setCursors((all) => (all.length > 1 ? all.slice(0, -1) : all))}
          >
            Previous page
          </Button>
          <span role="status" className="text-sm">
            Page {cursors.length}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!next || cursors.includes(next)}
            onClick={() => {
              if (next) setCursors((all) => (all.includes(next) ? all : [...all, next]));
            }}
          >
            Next page
          </Button>
        </nav>
      )}
    </section>
  );
}

function Unavailable({ retry }: { retry: () => void }) {
  return (
    <div className="space-y-2">
      <p role="alert">This project is unavailable or you no longer have access.</p>
      <Button type="button" variant="outline" size="sm" onClick={retry}>
        Check access again
      </Button>
    </div>
  );
}

function WorkspaceLists({ workspace, retry, options, ...slugs }: ViewProps & { workspace: Workspace }) {
  const scope = useId();
  const [denied, setDenied] = useState(false);
  if (denied) return <Unavailable retry={retry} />;
  const groups = { ...slugs, options, scope, projectId: workspace.project.id, deny: () => setDenied(true) };
  const filterKey = JSON.stringify(options);
  const statuses = options.status ? [options.status] : quarantineGroups[options.view];
  return (
    <>
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {workspace.org.name} / {workspace.project.name}
      </p>
      <QuarantineViewFilters
        key={filterKey}
        base={quarantineDashboardPath(slugs.orgSlug, slugs.projectSlug)}
        options={options}
        scope={scope}
        projectId={workspace.project.id}
        orgId={workspace.org.id}
        deny={groups.deny}
      />
      <div className={statuses.length > 1 ? "grid gap-4 lg:grid-cols-2" : "grid gap-4"}>
        {statuses.map((status) => (
          <Group key={status + filterKey} {...groups} status={status} />
        ))}
      </div>
    </>
  );
}

function Lookup({ orgSlug, projectSlug, options, retry }: ViewProps) {
  const scope = useId();
  const workspace = useQuery({
    ...queryOptions,
    queryKey: ["quarantine-workspace", scope, orgSlug, projectSlug],
    queryFn: ({ signal }) => resolveRunProject(orgSlug, projectSlug, signal),
  });
  if (workspace.isPending) return <p role="status">Loading project…</p>;
  if (isRunAccessError(workspace.error) || (workspace.isSuccess && !workspace.data))
    return <Unavailable retry={retry} />;
  if (workspace.isError) {
    return (
      <div className="space-y-2">
        <p role="alert">Couldn’t load the project.</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void workspace.refetch()}>
          Retry project
        </Button>
      </div>
    );
  }
  return (
    workspace.data && (
      <WorkspaceLists
        key={workspace.data.project.id}
        workspace={workspace.data}
        orgSlug={orgSlug}
        projectSlug={projectSlug}
        retry={retry}
        options={options}
      />
    )
  );
}

export function ProjectQuarantines(props: Slugs & { options: QuarantineViewOptions }) {
  const [attempt, setAttempt] = useState(0);
  return (
    <div className="space-y-4">
      <Link href="/runs" className={`${l} text-sm`}>
        Back to test runs
      </Link>
      <h1 className="text-2xl font-bold tracking-tight">Quarantine dashboard</h1>
      <Lookup key={attempt} {...props} retry={() => setAttempt((value) => value + 1)} />
    </div>
  );
}
