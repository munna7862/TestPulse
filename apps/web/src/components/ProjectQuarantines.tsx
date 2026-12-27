"use client";

import { useQuery } from "@tanstack/react-query";
import { can, type QuarantineStatus } from "@testpulse/shared";
import { Button } from "@testpulse/ui";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import {
  listProjectQuarantines,
  quarantineDashboardPath,
  quarantineGroups,
  quarantineHistoryPath,
  type QuarantineViewOptions,
} from "../lib/quarantines";
import { isRunAccessError, resolveRunProject } from "../lib/run-detail";
import { testCaseDashboardPath } from "../lib/test-case-detail";
import { quarantineStatusLabels } from "./quarantine-labels";
import { QuarantineCsvDownload } from "./QuarantineCsvDownload";
import { QuarantineBulkControls } from "./QuarantineBulkControls";
import { QuarantineHealth } from "./QuarantineHealth";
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
  selection?: { rows: ReadonlyMap<string, string>; busy: boolean; toggle: (id: string, title: string) => void };
};
type ViewProps = Slugs & { options: QuarantineViewOptions; retry: () => void };

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}

function Group({ orgSlug, projectSlug, scope, projectId, status, options, deny, selection }: GroupProps) {
  const heading = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const announcement = useRef<HTMLParagraphElement>(null);
  const requested = useRef(false);
  function beginNavigation() {
    title.current?.focus();
    requested.current = true;
    if (announcement.current) announcement.current.textContent = "";
  }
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
  useEffect(() => {
    if (!requested.current || page.isFetching || page.isPending) return;
    requested.current = false;
    if (page.isSuccess && announcement.current) {
      const count = page.data.data.length;
      announcement.current.textContent = `${label}, page ${cursors.length}, ${count} quarantine${count === 1 ? "" : "s"}.`;
    }
  }, [label, cursors.length, page.isFetching, page.isPending, page.isSuccess, page.data]);

  return (
    <section aria-labelledby={heading} className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-4">
      <h2
        ref={title}
        tabIndex={-1}
        id={heading}
        className="scroll-mt-20 text-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-4"
      >
        {label}
      </h2>
      <p ref={announcement} aria-live="polite" aria-atomic="true" className="sr-only" />
      {page.isPending ? (
        <p role="status" className="text-sm">
          Loading quarantines…
        </p>
      ) : page.isError ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">
            Couldn’t load quarantines.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              beginNavigation();
              void page.refetch();
            }}
          >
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
            const history = quarantineHistoryPath(orgSlug, projectSlug, row.id);
            return (
              <li key={row.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                {selection && (
                  <label className="flex w-fit items-start gap-2 break-all text-sm">
                    <input
                      type="checkbox"
                      className="mt-1 accent-primary"
                      checked={selection.rows.has(row.id)}
                      disabled={selection.busy || (selection.rows.size === 100 && !selection.rows.has(row.id))}
                      onChange={() => selection.toggle(row.id, title)}
                    />
                    Select {title}
                  </label>
                )}
                {href ? (
                  <Link className={`${l} [overflow-wrap:anywhere]`} prefetch={false} href={href}>
                    {title}
                  </Link>
                ) : (
                  <span className="[overflow-wrap:anywhere]">{title}</span>
                )}
                {history && (
                  <Link
                    className={`${l} block w-fit text-sm`}
                    prefetch={false}
                    href={history}
                    aria-label={`View quarantine history for ${title}`}
                  >
                    View quarantine history
                  </Link>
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
            onClick={() => {
              beginNavigation();
              setCursors((all) => (all.length > 1 ? all.slice(0, -1) : all));
            }}
          >
            Previous page
          </Button>
          <span className="text-sm">Page {cursors.length}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!next || cursors.includes(next)}
            onClick={() => {
              beginNavigation();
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
  const [denied, setDenied] = useState(false);
  const [writeDenied, setWriteDenied] = useState(false);
  if (denied) return <Unavailable retry={retry} />;
  const deny = () => setDenied(true);
  return (
    <ScopedLists
      key={JSON.stringify(options)}
      {...slugs}
      options={options}
      workspace={workspace}
      deny={deny}
      writeDenied={writeDenied}
      blockWrites={() => setWriteDenied(true)}
    />
  );
}

function ScopedLists({
  workspace,
  options,
  deny,
  writeDenied,
  blockWrites,
  ...slugs
}: Slugs & {
  workspace: Workspace;
  options: QuarantineViewOptions;
  deny: () => void;
  writeDenied: boolean;
  blockWrites: () => void;
}) {
  const scope = useId();
  const [rows, setRows] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const canBulk = options.view === "open" && can(workspace.project.role, "quarantine.transition");
  const selection =
    canBulk && !writeDenied
      ? {
          rows,
          busy,
          toggle: (id: string, title: string) =>
            setRows((previous) => {
              const next = new Map(previous);
              if (next.has(id)) next.delete(id);
              else if (next.size < 100) next.set(id, title);
              return next;
            }),
        }
      : undefined;
  const groups = { ...slugs, options, scope: `${scope}:${revision}`, projectId: workspace.project.id, deny, selection };
  const statuses = options.status ? [options.status] : quarantineGroups[options.view];
  return (
    <>
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {workspace.org.name} / {workspace.project.name}
      </p>
      <QuarantineHealth scope={`${scope}:${revision}`} projectId={workspace.project.id} deny={deny} />
      <QuarantineViewFilters
        base={quarantineDashboardPath(slugs.orgSlug, slugs.projectSlug)}
        options={options}
        scope={scope}
        projectId={workspace.project.id}
        orgId={workspace.org.id}
        deny={groups.deny}
      />
      <QuarantineCsvDownload projectId={workspace.project.id} filters={options} deny={deny} />
      {canBulk && (
        <QuarantineBulkControls
          rows={rows}
          busy={busy}
          enabled={!writeDenied}
          setBusy={setBusy}
          scope={scope}
          projectId={workspace.project.id}
          orgId={workspace.org.id}
          deny={deny}
          clear={() => setRows(new Map())}
          refresh={(lostWriteAccess) => {
            if (lostWriteAccess) blockWrites();
            setRevision((value) => value + 1);
          }}
        />
      )}
      <div className={statuses.length > 1 ? "grid gap-4 lg:grid-cols-2" : "grid gap-4"}>
        {statuses.map((status) => (
          <Group key={status + revision} {...groups} status={status} />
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
