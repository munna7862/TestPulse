"use client";

import { useQuery } from "@tanstack/react-query";
import type { QuarantineStatus, TestCaseDetail } from "@testpulse/shared";
import { Button } from "@testpulse/ui";
import type { ReactNode, Ref } from "react";
import { isRunAccessError } from "../lib/run-detail";
import { getCaseQuarantine } from "../lib/test-case-detail";
import { CloseQuarantineDialog } from "./CloseQuarantineDialog";
import { QuarantineInvestigationControls } from "./QuarantineInvestigationControls";

const statusLabels: Record<QuarantineStatus, string> = {
  ACTIVE: "Active",
  INVESTIGATING: "Investigating",
  RESOLVED: "Resolved",
  DISMISSED: "Dismissed",
};

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}

type Props = {
  data: TestCaseDetail;
  scope: string;
  orgId: string;
  canTransition: boolean;
  deny: () => void;
  notify: (message: string) => void;
  focusPanel: () => void;
  refreshCase: () => Promise<unknown>;
};
type RecordProps = Props & { quarantineId: string };

function QuarantineRecord({
  data,
  scope,
  deny,
  quarantineId,
  orgId,
  canTransition,
  notify,
  focusPanel,
  refreshCase,
}: RecordProps) {
  const detail = useQuery({
    queryKey: ["test-case", scope, data.projectId, data.id, "quarantine", quarantineId],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      try {
        return await getCaseQuarantine(data.projectId, data.id, quarantineId, signal);
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) deny();
        throw error;
      }
    },
  });

  if (detail.isPending) return <p role="status">Loading quarantine details…</p>;
  if (detail.isError) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-destructive">
          Couldn’t load quarantine details.
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => void detail.refetch()}>
          Retry quarantine
        </Button>
      </div>
    );
  }

  const { data: record, meta } = detail.data;
  const status = record.status;
  const refresh = async () => {
    await Promise.all([detail.refetch(), refreshCase()]);
  };
  return (
    <>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="font-medium">Status</dt>
          <dd>{statusLabels[record.status]}</dd>
        </div>
        <div>
          <dt className="font-medium">Opened</dt>
          <dd>
            <Timestamp value={record.createdAt} />
          </dd>
        </div>
        <div>
          <dt className="font-medium">{record.closedAt ? "Closed" : "Response due"}</dt>
          <dd>
            <Timestamp value={record.closedAt ?? record.slaDueAt} />
          </dd>
        </div>
        <div>
          <dt className="font-medium">Assignee</dt>
          <dd className="break-all">{record.assigneeId ? `User ${record.assigneeId}` : "Unassigned"}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="font-medium">Reason</dt>
          <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{record.reason}</dd>
        </div>
        {record.closingNote && (
          <div className="sm:col-span-2">
            <dt className="font-medium">Closing note</dt>
            <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{record.closingNote}</dd>
          </div>
        )}
      </dl>
      {canTransition && (status === "ACTIVE" || status === "INVESTIGATING") && (
        <>
          <QuarantineInvestigationControls
            orgId={orgId}
            projectId={data.projectId}
            testCaseId={data.id}
            quarantineId={quarantineId}
            scope={scope}
            isActive={status === "ACTIVE"}
            assigneeId={record.assigneeId}
            deny={deny}
            notify={notify}
            focusPanel={focusPanel}
            refresh={refresh}
          />
          <CloseQuarantineDialog
            projectId={data.projectId}
            testCaseId={data.id}
            quarantineId={quarantineId}
            status={status}
            deny={deny}
            notify={notify}
            focusPanel={focusPanel}
            refresh={refresh}
          />
        </>
      )}
      <h3 id="quarantine-audit-heading" className="font-semibold">
        Recent quarantine activity
      </h3>
      {record.transitions.length === 0 ? (
        <p className="text-sm text-muted-foreground">No activity recorded.</p>
      ) : (
        <ol className="divide-y divide-border" aria-labelledby="quarantine-audit-heading">
          {record.transitions.map((row) => (
            <li key={row.id} className="space-y-1 py-2 text-sm">
              <p className="font-medium">
                {row.fromStatus === null
                  ? "Quarantine opened"
                  : row.fromStatus === row.toStatus
                    ? "Assignee updated"
                    : `${statusLabels[row.fromStatus]} → ${statusLabels[row.toStatus]}`}
              </p>
              <p className="break-all text-muted-foreground">
                {row.actorUserId ? `User ${row.actorUserId}` : "System"} · <Timestamp value={row.createdAt} />
              </p>
              {row.note && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{row.note}</p>}
            </li>
          ))}
        </ol>
      )}
      {meta.cursor && <p className="text-sm text-muted-foreground">Showing the latest {meta.limit} entries.</p>}
    </>
  );
}

type PanelProps = Props & {
  headingRef: Ref<HTMLHeadingElement>;
  notice: string;
  actions: ReactNode;
};

export function TestCaseQuarantinePanel({ headingRef, notice, actions, ...props }: PanelProps) {
  const quarantineId = props.data.quarantine?.id;
  return (
    <section
      aria-labelledby="case-quarantine-heading"
      className="space-y-3 rounded-lg border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="case-quarantine-heading" ref={headingRef} tabIndex={-1} className="text-lg font-semibold">
          Quarantine
        </h2>
        {actions}
      </div>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {quarantineId ? (
        <QuarantineRecord key={quarantineId} {...props} quarantineId={quarantineId} />
      ) : (
        <p className="text-sm text-muted-foreground">No quarantine has been recorded for this test.</p>
      )}
    </section>
  );
}
