"use client";

import { useQuery } from "@tanstack/react-query";
import { can, ChangeQuarantineBodySchema } from "@testpulse/shared";
import { Button } from "@testpulse/ui";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { ApiClientError } from "../lib/api-client";
import { createMembersClient } from "../lib/members";
import { isRunAccessError } from "../lib/run-detail";
import { changeCaseQuarantine } from "../lib/test-case-detail";

const memberClient = createMembersClient();

type Props = {
  orgId: string;
  projectId: string;
  testCaseId: string;
  quarantineId: string;
  scope: string;
  isActive: boolean;
  assigneeId: string | null;
  deny: () => void;
  notify: (message: string) => void;
  focusPanel: () => void;
  refresh: () => Promise<void>;
};

export function QuarantineInvestigationControls({
  orgId,
  projectId,
  testCaseId,
  quarantineId,
  scope,
  isActive,
  assigneeId,
  deny,
  notify,
  focusPanel,
  refresh,
}: Props) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<string | undefined>();
  const [start, setStart] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const members = useQuery({
    queryKey: ["test-case", scope, projectId, quarantineId, "investigation-assignees", orgId],
    enabled: expanded,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      try {
        return (await memberClient.listMembers(orgId, signal)).filter(({ role }) => can(role, "quarantine.transition"));
      } catch (error) {
        if (!signal.aborted && isRunAccessError(error)) deny();
        throw error;
      }
    },
  });
  const assignee = draft ?? assigneeId ?? "";
  const changeAssignee = assignee !== (assigneeId ?? "");
  const startUnassigned = isActive && start && !assignee;
  const showsSelected = !members.isError && members.data?.some(({ userId }) => userId === assignee);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || (!changeAssignee && !startUnassigned)) return;
    if (changeAssignee && assignee && !showsSelected) {
      setError("Choose an eligible assignee or leave the quarantine unassigned.");
      return;
    }

    const parsed = ChangeQuarantineBodySchema.safeParse(
      startUnassigned
        ? { status: "INVESTIGATING", ...(changeAssignee ? { assigneeId: null } : {}) }
        : { assigneeId: assignee || null },
    );
    if (!parsed.success) {
      setError("Choose an eligible assignee or leave the quarantine unassigned.");
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    notify("");
    try {
      await changeCaseQuarantine(projectId, testCaseId, quarantineId, parsed.data, controller.signal);
      if (controller.signal.aborted) return;
      notify("Investigation updated.");
      await refresh();
      if (!controller.signal.aborted) {
        setDraft(undefined);
        setStart(false);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isRunAccessError(error)) {
        deny();
      } else if (error instanceof ApiClientError && error.status === 409 && error.error.code === "CONFLICT") {
        focusPanel();
        notify("This quarantine changed. Check its current status before trying again.");
        await refresh();
        if (!controller.signal.aborted) {
          setDraft(undefined);
          setStart(false);
        }
      } else if (error instanceof ApiClientError && error.status === 400 && changeAssignee && assignee) {
        setDraft(undefined);
        void members.refetch();
        setError("That assignee may no longer be eligible. Choose another or leave it unassigned.");
      } else {
        setError("Couldn’t update the investigation. Try again.");
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <div className="space-y-3">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-expanded={expanded}
        aria-controls={id}
        disabled={pending}
        onClick={() => {
          if (expanded) {
            setDraft(undefined);
            setStart(false);
            setError("");
          }
          setExpanded(!expanded);
        }}
      >
        {expanded ? "Hide investigation controls" : "Manage investigation"}
      </Button>
      <div id={id} hidden={!expanded}>
        {expanded && (
          <form
            aria-label="Investigation controls"
            className="space-y-3 rounded-md border border-border p-3"
            onSubmit={(event) => void submit(event)}
          >
            <div className="space-y-1">
              <label htmlFor={`${id}-assignee`} className="block text-sm font-medium">
                Investigation assignee
              </label>
              <select
                id={`${id}-assignee`}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                value={assignee}
                disabled={pending || members.isPending}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setStart(false);
                }}
              >
                <option value="">Unassigned</option>
                {assignee && !showsSelected && <option value={assignee}>Current selection (not in list)</option>}
                {!members.isError &&
                  members.data?.map(({ userId, name, email }) => (
                    <option key={userId} value={userId}>
                      {name || email}
                    </option>
                  ))}
              </select>
              {members.isPending && (
                <p role="status" className="text-sm text-muted-foreground">
                  Loading assignees…
                </p>
              )}
              {members.isError && (
                <>
                  <p className="text-sm text-muted-foreground">Couldn’t load assignees.</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => void members.refetch()}
                  >
                    Retry assignees
                  </Button>
                </>
              )}
            </div>
            {isActive && (
              <p className="text-sm text-muted-foreground">Assigning an active quarantine also starts investigation.</p>
            )}
            {isActive && !assignee && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={start}
                  disabled={pending}
                  onChange={(event) => setStart(event.target.checked)}
                />
                Start investigation without assigning
              </label>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" size="sm" disabled={pending || (!changeAssignee && !startUnassigned)}>
              {pending ? "Saving…" : "Save investigation"}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
