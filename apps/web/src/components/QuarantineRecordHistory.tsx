"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@testpulse/ui";
import Link from "next/link";
import { useId, useState } from "react";
import { quarantineDashboardPath, readProjectQuarantine } from "../lib/quarantines";
import { isRunAccessError, resolveRunProject } from "../lib/run-detail";
import { testCaseDashboardPath } from "../lib/test-case-detail";
import { QuarantineAuditEntries, QuarantineRecordSummary } from "./QuarantineRecordView";
import { QuarantineCaseComments } from "./QuarantineCaseComments";

type Props = { orgSlug: string; projectSlug: string; quarantineId: string };
const queryOptions = { gcTime: 0, retry: false } as const;
const linkClass = "w-fit font-medium text-primary-link hover:underline";

function Unavailable() {
  return <p role="alert">This quarantine is unavailable or you no longer have access.</p>;
}

function Retry({ retry }: { retry: () => void }) {
  return (
    <div className="space-y-2">
      <p role="alert" className="text-sm text-destructive">
        Couldn’t load quarantine history.
      </p>
      <Button type="button" variant="outline" size="sm" onClick={retry}>
        Retry quarantine history
      </Button>
    </div>
  );
}

function RecordPages({ orgSlug, projectSlug, quarantineId, projectId }: Props & { projectId: string }) {
  const scope = useId();
  const auditHeading = useId();
  const [denied, setDenied] = useState(false);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const cursor = cursors.at(-1) ?? null;
  const detail = useQuery({
    ...queryOptions,
    enabled: !denied,
    queryKey: ["quarantine-history", scope, projectId, quarantineId, cursor],
    queryFn: ({ signal }) => readProjectQuarantine(projectId, quarantineId, cursor, signal),
  });
  if (denied || isRunAccessError(detail.error)) return <Unavailable />;
  const next = detail.isSuccess ? detail.data.meta.cursor : null;
  const newer = cursors.length > 1;
  const older = Boolean(next && !cursors.includes(next));
  const casePath = detail.isSuccess ? testCaseDashboardPath(orgSlug, projectSlug, detail.data.data.testCaseId) : null;

  return (
    <section aria-labelledby={auditHeading} className="space-y-4 rounded-lg border border-border bg-card p-4">
      <h2 id={auditHeading} className="text-lg font-semibold">
        Quarantine activity
      </h2>
      {detail.isPending ? (
        <p role="status">Loading quarantine history…</p>
      ) : detail.isError ? (
        <Retry retry={() => void detail.refetch()} />
      ) : (
        <>
          {casePath && (
            <Link className={linkClass} prefetch={false} href={casePath}>
              View test case
            </Link>
          )}
          <QuarantineRecordSummary record={detail.data.data} />
          <QuarantineAuditEntries transitions={detail.data.data.transitions} labelledBy={auditHeading} />
          <QuarantineCaseComments
            key={detail.data.data.testCaseId}
            projectId={projectId}
            quarantineId={quarantineId}
            testCaseId={detail.data.data.testCaseId}
            deny={() => setDenied(true)}
          />
        </>
      )}
      {(newer || older) && (
        <nav aria-label="Quarantine history pages" className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!newer || detail.isPending}
            onClick={() => setCursors((previous) => (previous.length > 1 ? previous.slice(0, -1) : previous))}
          >
            Newer activity
          </Button>
          <span role="status" className="text-sm">
            Page {cursors.length}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!older}
            onClick={() => {
              if (next) setCursors((previous) => (previous.includes(next) ? previous : [...previous, next]));
            }}
          >
            Older activity
          </Button>
        </nav>
      )}
    </section>
  );
}

export function QuarantineRecordHistory(props: Props) {
  const scope = useId();
  const workspace = useQuery({
    ...queryOptions,
    queryKey: ["quarantine-history-workspace", scope, props.orgSlug, props.projectSlug],
    queryFn: ({ signal }) => resolveRunProject(props.orgSlug, props.projectSlug, signal),
  });

  return (
    <div className="space-y-4">
      <Link
        className={`${linkClass} text-sm`}
        prefetch={false}
        href={quarantineDashboardPath(props.orgSlug, props.projectSlug)}
      >
        Back to quarantine dashboard
      </Link>
      <h1 className="text-2xl font-bold tracking-tight">Quarantine history</h1>
      {workspace.isPending ? (
        <p role="status">Loading project…</p>
      ) : isRunAccessError(workspace.error) || (workspace.isSuccess && !workspace.data) ? (
        <Unavailable />
      ) : workspace.isError ? (
        <Retry retry={() => void workspace.refetch()} />
      ) : workspace.data ? (
        <RecordPages key={workspace.data.project.id} {...props} projectId={workspace.data.project.id} />
      ) : null}
    </div>
  );
}
