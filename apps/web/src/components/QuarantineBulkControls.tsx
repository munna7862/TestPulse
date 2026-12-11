"use client";

import { useQuery } from "@tanstack/react-query";
import { can, ChangeQuarantineBodySchema } from "@testpulse/shared";
import { Button } from "@testpulse/ui";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { createMembersClient } from "../lib/members";
import { changeProjectQuarantines } from "../lib/quarantines";
import { isRunAccessError } from "../lib/run-detail";

const memberClient = createMembersClient();
const field = "block w-full rounded-md border border-input bg-background px-3 py-2 text-sm";
const unassigned = "unassigned";

type Props = {
  rows: ReadonlyMap<string, string>;
  busy: boolean;
  enabled: boolean;
  scope: string;
  orgId: string;
  projectId: string;
  setBusy: (busy: boolean) => void;
  deny: () => void;
  clear: () => void;
  refresh: (lostWriteAccess: boolean) => void;
};

type Report = { text: string; issues: { id: string; title: string; message: string }[] };

export function QuarantineBulkControls({
  rows,
  busy,
  enabled,
  scope,
  orgId,
  projectId,
  setBusy,
  deny,
  clear,
  refresh,
}: Props) {
  const id = useId();
  const [action, setAction] = useState("");
  const [note, setNote] = useState("");
  const [assignee, setAssignee] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const controller = useRef<AbortController | null>(null);
  const summary = useRef<HTMLParagraphElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (report) summary.current?.focus();
  }, [report]);

  const assign = action === "assign";
  const close = action === "RESOLVED" || action === "DISMISSED";
  const members = useQuery({
    queryKey: ["quarantine-bulk-assignees", scope, orgId, projectId],
    enabled: enabled && rows.size > 0 && assign,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      try {
        return (await memberClient.listMembers(orgId, signal)).filter(({ role }) => can(role, "quarantine.transition"));
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) deny();
        throw error;
      }
    },
  });
  const validAssignee =
    assignee === unassigned || (members.isSuccess && members.data.some(({ userId }) => userId === assignee));
  const countLabel = `${rows.size} quarantine${rows.size === 1 ? "" : "s"}`;
  const reset = () => {
    clear();
    setAction("");
    setNote("");
    setAssignee("");
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled || !rows.size || controller.current || (close && !note.trim()) || (assign && !validAssignee)) return;
    const parsed = ChangeQuarantineBodySchema.safeParse(
      assign
        ? { assigneeId: assignee === unassigned ? null : assignee }
        : { status: action, ...(close ? { note } : {}) },
    );
    if (!parsed.success) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setReport(null);
    try {
      const data = await changeProjectQuarantines(
        projectId,
        { quarantineIds: [...rows.keys()], action: parsed.data },
        abort.signal,
      );
      if (abort.signal.aborted) return;
      const changed = data.filter((item) => item.ok && item.changed).length;
      const unchanged = data.filter((item) => item.ok && !item.changed).length;
      const uncertain = data.filter((item) => !item.ok && item.error.code === "OUTCOME_UNKNOWN").length;
      const issues = data.flatMap((item) =>
        item.ok
          ? []
          : [
              {
                id: item.id,
                title: rows.get(item.id) ?? "Selected quarantine",
                message: item.error.message,
              },
            ],
      );
      setReport({
        text: `${changed} changed, ${unchanged} unchanged, ${issues.length - uncertain} failed, ${uncertain} need verification.`,
        issues,
      });
      reset();
      refresh(data.some((item) => !item.ok && item.error.code === "FORBIDDEN"));
    } catch (error) {
      if (abort.signal.aborted) return;
      if (isRunAccessError(error)) {
        deny();
      } else {
        setReport({ text: "Couldn’t confirm the changes. Check the refreshed list before trying again.", issues: [] });
        reset();
        refresh(false);
      }
    } finally {
      controller.current = null;
      if (!abort.signal.aborted) setBusy(false);
    }
  }

  return (
    <section aria-label="Bulk quarantine controls" className="space-y-3 rounded-lg border border-border bg-card p-4">
      {!enabled && <p role="status">You no longer have permission to edit quarantines.</p>}
      {enabled && rows.size === 0 && (
        <p className="text-sm">Select open quarantines to apply one change to up to 100 tests.</p>
      )}
      {enabled && rows.size > 0 && (
        <form aria-label="Bulk quarantine action" onSubmit={(event) => void submit(event)}>
          <fieldset disabled={busy} className="space-y-3">
            <legend className="font-semibold">{countLabel} selected</legend>
            <ul aria-label="Selected quarantines" className="max-h-40 list-disc overflow-auto pl-5 text-sm">
              {[...rows].map(([key, title]) => (
                <li key={key} className="[overflow-wrap:anywhere]">
                  {title}
                </li>
              ))}
            </ul>
            <div className="space-y-1">
              <label htmlFor={`${id}-action`} className="text-sm font-medium">
                Action
              </label>
              <select
                id={`${id}-action`}
                className={field}
                value={action}
                onChange={(event) => {
                  setAction(event.target.value);
                  setNote("");
                  setAssignee("");
                }}
              >
                <option value="">Choose an action</option>
                <option value="assign">Assign or unassign</option>
                <option value="INVESTIGATING">Start investigation</option>
                <option value="RESOLVED">Resolve</option>
                <option value="DISMISSED">Dismiss</option>
              </select>
            </div>
            {assign && (
              <div className="space-y-1">
                <label htmlFor={`${id}-assignee`} className="text-sm font-medium">
                  New assignee
                </label>
                <select
                  id={`${id}-assignee`}
                  className={field}
                  value={assignee}
                  onChange={(event) => setAssignee(event.target.value)}
                >
                  <option value="">Choose an assignee</option>
                  <option value={unassigned}>Unassigned</option>
                  {members.isSuccess &&
                    members.data.map(({ userId, name }) => (
                      <option key={userId} value={userId}>
                        {name || "Workspace member"}
                      </option>
                    ))}
                </select>
                {members.isLoading && (
                  <p role="status" className="text-sm">
                    Loading assignees…
                  </p>
                )}
                {members.isError && (
                  <div className="space-y-1">
                    <p role="alert" className="text-sm">
                      Couldn’t load assignees.
                    </p>
                    <Button type="button" variant="outline" size="sm" onClick={() => void members.refetch()}>
                      Retry assignees
                    </Button>
                  </div>
                )}
              </div>
            )}
            {close && (
              <div className="space-y-1">
                <label htmlFor={`${id}-note`} className="text-sm font-medium">
                  {action === "RESOLVED" ? "Closing note" : "Dismissal reason"}
                </label>
                <textarea
                  id={`${id}-note`}
                  className={field}
                  rows={2}
                  maxLength={1000}
                  value={note}
                  required
                  onChange={(event) => setNote(event.target.value)}
                />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                size="sm"
                disabled={!action || (close && !note.trim()) || (assign && !validAssignee)}
              >
                Apply to {countLabel}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={reset}>
                Clear selection
              </Button>
            </div>
          </fieldset>
        </form>
      )}
      {busy && (
        <p role="status" className="text-sm">
          Applying changes…
        </p>
      )}
      {report && (
        <div className="space-y-1 text-sm">
          <p ref={summary} tabIndex={-1} className="font-medium">
            {report.text}
          </p>
          {report.issues.length > 0 && (
            <ul aria-label="Quarantines that need attention" className="list-disc pl-5">
              {report.issues.map(({ id, title, message }) => (
                <li key={id} className="[overflow-wrap:anywhere]">
                  {title}: {message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
