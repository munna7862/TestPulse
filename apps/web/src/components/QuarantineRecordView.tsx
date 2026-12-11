import type { QuarantineDetailResponseSchema } from "@testpulse/shared";
import type { z } from "zod";
import { quarantineStatusLabels as statusLabels } from "./quarantine-labels";

type RecordDetail = z.output<typeof QuarantineDetailResponseSchema>["data"];

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}

export function QuarantineRecordSummary({ record }: { record: RecordDetail }) {
  return (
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
  );
}

export function QuarantineAuditEntries({
  transitions,
  labelledBy,
}: {
  transitions: RecordDetail["transitions"];
  labelledBy: string;
}) {
  return (
    <>
      {transitions.length === 0 ? (
        <p className="text-sm text-muted-foreground">No activity recorded.</p>
      ) : (
        <ol className="divide-y divide-border" aria-labelledby={labelledBy}>
          {transitions.map((row) => (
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
    </>
  );
}
